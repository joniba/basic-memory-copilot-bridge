import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { lstat, mkdir, mkdtemp, open, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { FileStateStore } from '../extension/bridge.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const artifacts = join(root, '.test-artifacts');
await mkdir(artifacts, { recursive: true });
const run = await mkdtemp(join(artifacts, 'state-lock-'));
const moduleUrl = new URL('../extension/bridge.mjs', import.meta.url).href;

async function fixture() {
  const directory = await mkdtemp(join(run, 'case-'));
  const store = new FileStateStore(directory, 'lock-session');
  await store.transaction(state => {
    state.baselineTokens = 1000;
    state.lastContextTokens = 1000;
    state.tokenLimit = 200000;
  });
  return { directory, store, lockPath: `${store.path}.lock` };
}

test('Windows state transactions recover after a writer is forcibly terminated', {
  skip: process.platform !== 'win32', timeout: 15000,
}, async () => {
  const f = await fixture();
  const worker = join(f.directory, 'worker.mjs');
  await writeFile(worker, `
const { FileStateStore } = await import(process.argv[2]);
process.stdin.resume();
const store = new FileStateStore(process.argv[3], 'lock-session');
await store.transaction(async state => {
  state.lastContextTokens = 9999;
  process.stdout.write('locked\\n');
  await new Promise(() => {});
});
`, { flag: 'wx' });
  const child = spawn(process.execPath, [worker, moduleUrl, f.directory], {
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  let stderr = '';
  child.stderr.on('data', data => { stderr += data.toString(); });
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  let timer;
  const locked = new Promise((resolve, reject) => {
    let output = '';
    timer = setTimeout(() => reject(new Error('State-lock worker did not enter its transaction.')), 5000);
    child.stdout.on('data', data => {
      output += data.toString();
      if (output.includes('locked\n')) resolve();
    });
    child.once('error', reject);
    child.once('exit', () => reject(new Error(`State-lock worker exited early: ${stderr}`)));
  });
  try {
    await locked;
    assert.equal(child.kill('SIGKILL'), true);
    await exited;
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await exited;
    }
  }
  assert.equal(JSON.parse(await readFile(f.store.path, 'utf8')).lastContextTokens, 1000);
  await f.store.transaction(state => { state.lastContextTokens = 2000; });
  assert.equal(JSON.parse(await readFile(f.store.path, 'utf8')).lastContextTokens, 2000);
  await assert.rejects(lstat(f.lockPath), { code: 'ENOENT' });
});

test('an active state transaction excludes another writer', { timeout: 10000 }, async () => {
  const f = await fixture();
  let enter;
  let release;
  const entered = new Promise(resolve => { enter = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const held = f.store.transaction(async () => {
    enter();
    await gate;
  });
  await entered;
  try {
    await assert.rejects(open(f.lockPath, 'wx'), { code: 'EEXIST' });
    await assert.rejects(new FileStateStore(f.directory, 'lock-session').transaction(() => {}),
      { code: 'EEXIST' });
  } finally {
    release();
    await held;
  }
  await f.store.transaction(state => { state.lastContextTokens = 2000; });
});

test('unknown legacy regular-file locks are not automatically removed', async () => {
  const f = await fixture();
  await writeFile(f.lockPath, 'legacy-owner', { flag: 'wx' });
  await assert.rejects(f.store.transaction(() => {}), { code: 'EEXIST' });
  assert.equal(await readFile(f.lockPath, 'utf8'), 'legacy-owner');
});

test('nonempty coordination directories retain their contents', async () => {
  const f = await fixture();
  await mkdir(f.lockPath);
  const retained = join(f.lockPath, 'retained.txt');
  await writeFile(retained, 'retain this evidence', { flag: 'wx' });
  await assert.rejects(f.store.transaction(() => {}), { code: 'EEXIST' });
  assert.equal(await readFile(retained, 'utf8'), 'retain this evidence');
});

test('Windows directory links are not recovered or changed', {
  skip: process.platform !== 'win32',
}, async () => {
  const f = await fixture();
  const target = join(f.directory, 'linked-target');
  await mkdir(target);
  const retained = join(target, 'retained.txt');
  await writeFile(retained, 'retain linked data', { flag: 'wx' });
  await symlink(target, f.lockPath, 'junction');
  await assert.rejects(f.store.transaction(() => {}), { code: 'EEXIST' });
  assert.equal((await lstat(f.lockPath)).isSymbolicLink(), true);
  assert.equal(await readFile(retained, 'utf8'), 'retain linked data');
});

test('Windows recovery diagnostics cannot block an otherwise valid state transaction', {
  skip: process.platform !== 'win32',
}, async t => {
  const f = await fixture();
  await mkdir(f.lockPath);
  t.mock.method(console, 'error', () => { throw new Error('synthetic diagnostic failure'); });
  await f.store.transaction(state => { state.lastContextTokens = 2000; });
  assert.equal(JSON.parse(await readFile(f.store.path, 'utf8')).lastContextTokens, 2000);
  await assert.rejects(lstat(f.lockPath), { code: 'ENOENT' });
});

test('a legacy writer can acquire its file marker after the new transaction ends', async () => {
  const f = await fixture();
  const legacy = await open(f.lockPath, 'wx');
  try {
    await assert.rejects(f.store.transaction(() => {}), { code: 'EEXIST' });
  } finally {
    await legacy.close();
    await unlink(f.lockPath);
  }
  await f.store.transaction(state => { state.lastContextTokens = 2000; });
});
