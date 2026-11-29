import { lstat, mkdir, open, readdir, rmdir, unlink } from 'node:fs/promises';
import { acquireWindowsLock } from './file-lock.mjs';

const codes = new Set(['EEXIST', 'EADDRINUSE', 'EACCES', 'EPERM', 'ENOENT', 'ENOTEMPTY', 'EIO']);
let diagnosticFailures = 0;

function report(sessionId, decision, kind, code) {
  try {
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(), event: 'state-lock', sessionId,
      decision, kind, ...(code === undefined ? {} : { code: codes.has(code) ? code : 'UNKNOWN' }),
      ...(diagnosticFailures ? { droppedDiagnostics: diagnosticFailures } : {}),
    }));
    diagnosticFailures = 0;
  } catch {
    diagnosticFailures = Math.min(diagnosticFailures + 1, Number.MAX_SAFE_INTEGER);
  }
}

function conflict(sessionId, kind) {
  report(sessionId, 'blocked', kind, 'EEXIST');
  return Object.assign(new Error('state-lock-conflict'), { code: 'EEXIST' });
}

export async function acquireStateLock(path, sessionId) {
  if (process.platform !== 'win32') {
    const handle = await open(path, 'wx');
    return { close: () => handle.close(), release: () => unlink(path), releaseFirst: false };
  }
  let guard;
  try {
    guard = await acquireWindowsLock(path, 'copilot-state-lock',
      error => report(sessionId, 'guard-error', 'os', error.code));
  } catch (error) {
    if (error.code === 'EADDRINUSE') {
      report(sessionId, 'blocked', 'active-os-owner', 'EADDRINUSE');
      throw Object.assign(new Error('state-lock-conflict', { cause: error }), { code: 'EEXIST' });
    }
    throw error;
  }
  try {
    let info;
    try { info = await lstat(path); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (info) {
      if (info.isSymbolicLink() || !info.isDirectory()) throw conflict(sessionId, 'legacy-or-linked');
      if ((await readdir(path)).length) throw conflict(sessionId, 'nonempty-directory');
      report(sessionId, 'recovered', 'empty-directory', undefined);
    } else {
      // An empty directory excludes older exclusive-create file writers.
      await mkdir(path, { mode: 0o700 });
      info = await lstat(path);
      if (info.isSymbolicLink() || !info.isDirectory()) throw conflict(sessionId, 'changed-owner');
    }
    const identity = { dev: info.dev, ino: info.ino, birthtimeMs: info.birthtimeMs };
    return {
      releaseFirst: true,
      close: () => guard.close(),
      release: async () => {
        const current = await lstat(path);
        if (current.isSymbolicLink() || !current.isDirectory()
          || current.dev !== identity.dev || current.ino !== identity.ino
          || current.birthtimeMs !== identity.birthtimeMs) {
          throw conflict(sessionId, 'changed-owner');
        }
        try { await rmdir(path); }
        catch (error) {
          report(sessionId, 'release-failed', 'directory', error.code);
          throw error;
        }
      },
    };
  } catch (error) {
    await guard.close();
    throw error;
  }
}
