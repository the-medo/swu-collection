import { join } from 'node:path';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { root, sha, storage } from '../eval/storage.ts';
import type { searchPolicy } from '../agent.ts';

export const baseline = 'ef22785e29b0fb9480138a410f26d6fe8d7c9489';
const directory = join(storage, 'pins', baseline);
const modules = ['agent', 'search', 'moves', 'profile', 'evaluate', 'tactical'].map(
  name => name + '.ts',
);

// Keep both policies on one engine, projector, determinizer and host. Only
// the six policy modules come from Git, under an ignored isolated directory.
let ready = false;
export function prepareBaseline(write = true) {
  const hashes: Record<string, string> = {};
  const bot = join(directory, 'bot');
  if (write) mkdirSync(bot, { recursive: true });
  if (realpathSync(bot) !== bot) throw new Error('Invalid baseline path');
  for (const name of modules) {
    const f = join(bot, name);
    const src = Bun.spawnSync(['git', 'show', baseline + ':play/bot/' + name], { cwd: root });
    if (!src.success) throw new Error('Missing local baseline commit ' + baseline);
    if (write && !existsSync(f)) writeFileSync(f, src.stdout, { flag: 'wx', mode: 0o600 });
    if (realpathSync(f) !== f || !src.stdout.equals(readFileSync(f)))
      throw new Error('Modified baseline ' + name);
    hashes[name] = sha(src.stdout);
  }
  for (const name of [
    'engine',
    'cards',
    'bot/eval',
    'bot/beliefs',
    'bot/determinize.ts',
    'bot/sim.ts',
    'bot/random.ts',
  ]) {
    const link = join(directory, name),
      target = join(root, 'play', name);
    if (write && !existsSync(link)) symlinkSync(target, link);
    if (realpathSync(link) !== target) throw new Error('Incorrect baseline dependency ' + name);
  }
  ready = true;
  return hashes;
}

export function original(): typeof searchPolicy {
  if (!ready) prepareBaseline();
  return require(join(directory, 'bot', 'agent.ts')).searchPolicy;
}
