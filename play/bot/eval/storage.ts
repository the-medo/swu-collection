import { createHash } from 'node:crypto';
import { realpathSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

export const root = realpathSync(resolve(import.meta.dir, '../../..'));
export const storage = join(root, '.swubase/swubot');
export const sha = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const canonicalOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// One writer per run. Reserve space before starting a batch as well as
// before committing artifacts. Workers return bounded results to this writer.
export function capacity(bytes: number) {
  mkdirSync(storage, { recursive: true });
  if (realpathSync(storage) !== storage) throw new Error('Artifact root must stay in the worktree');
  const usage = Bun.spawnSync(['du', '-sk', '--', storage], { stdout: 'pipe' });
  const used = Number(usage.stdout.toString().split(/\s/)[0]) * 1024;
  if (
    !usage.success ||
    !Number.isSafeInteger(used) ||
    !Number.isSafeInteger(bytes) ||
    bytes < 0 ||
    used + bytes >= 40_000_000_000
  )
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
