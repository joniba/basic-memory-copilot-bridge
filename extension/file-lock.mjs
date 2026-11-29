import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { createServer } from 'node:net';
import { basename, dirname, join } from 'node:path';

export async function acquireWindowsLock(path, namespace, report = () => {}) {
  const key = createHash('sha256')
    .update(join(await realpath(dirname(path)), basename(path)).toLowerCase()).digest('hex');
  const server = createServer(socket => socket.destroy());
  return new Promise((resolve, reject) => {
    const failed = error => {
      server.removeListener('listening', ready);
      reject(error);
    };
    const ready = () => {
      server.removeListener('error', failed);
      server.on('error', report);
      server.unref();
      let closing;
      resolve({
        close: () => closing ??= new Promise((done, failedClose) =>
          server.close(error => error ? failedClose(error) : done())),
      });
    };
    server.once('error', failed);
    server.once('listening', ready);
    server.listen(`\\\\.\\pipe\\${namespace}-${key}`);
  });
}
