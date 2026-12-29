import { closeSync, fsyncSync, openSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

// Publish data before its commit marker. Syncing the containing directory
// also makes that order durable across a restart on the Linux actor host.
export function durable(path: string, data: Uint8Array | string) {
  const tmp = path + '.' + randomUUID() + '.tmp';
  const file = openSync(tmp, 'wx', 0o600);
  try {
    writeFileSync(file, data);
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  renameSync(tmp, path);
  const dir = openSync(dirname(path), 'r');
  try {
    fsyncSync(dir);
  } finally {
    closeSync(dir);
  }
}

export const writeJSON = (path: string, value: unknown) =>
  durable(path, JSON.stringify(value) + '\n');
