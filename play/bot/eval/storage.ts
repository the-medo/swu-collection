import { createHash } from 'node:crypto';
import { realpathSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

export const root = realpathSync(resolve(import.meta.dir, '../../..'));
export const storage = join(root, '.swubase/swubot');
export const sha = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const canonicalOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// A worker can rename a temporary file between du reading its name and
// statting it. Never trust a partial count. Only repeat failed measurements.
export function quota(cloud: boolean, gb: number) {
  if (!Number.isSafeInteger(gb) || gb < 1 || gb > (cloud ? 100_000 : 40))
    throw new Error('Invalid SWUBot disk cap');
  return gb * 1_000_000_000;
}

export function capacity(bytes: number, dir = storage, limit = 40_000_000_000) {
  mkdirSync(dir, { recursive: true });
  if (realpathSync(dir) !== dir) throw new Error('Artifact root must stay in the worktree');
  if (Number.isSafeInteger(bytes) && bytes >= 0) {
    for (let i = 0; i < 3; i++) {
      const usage = Bun.spawnSync(['du', '-sk', '--', dir], { stdout: 'pipe', stderr: 'pipe' });
      if (!usage.success) continue;
      const used = Number(usage.stdout.toString().match(/^(\d+)\s/)?.[1]) * 1024;
      if (Number.isSafeInteger(used) && used + bytes < limit) return;
      break;
    }
  }
  throw new Error('SWUBot artifact quota exceeded or unavailable');
}
export function storeFile(dir: string, name: string, data: string) {
  if (
    !realpathSync(dir).startsWith(storage + sep) ||
    !/^[\w.-]+$/.test(name) ||
    name.startsWith('.')
  )
    throw new Error('Invalid run output path');
  writeFileSync(join(dir, name), data, { flag: 'wx', mode: 0o600 });
}
