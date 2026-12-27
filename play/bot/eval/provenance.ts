import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { versions } from '../../engine/model.ts';
import { root, sha } from './storage.ts';
import { isAnchor, type Spec } from './registry.ts';

const paths = [
  'play/bot',
  'play/engine',
  'play/cards',
  'play/host/session.ts',
  'play/projection',
  'play/view',
  'play/testing/scenario.ts',
  'play/testing/helpers.ts',
  'play/package.json',
  'package.json',
];
function git(...args: string[]) {
  const cmd = Bun.spawnSync(['git', ...args], { cwd: root });
  if (!cmd.success) throw new Error('Cannot identify the evaluated source');
  return cmd.stdout.toString();
}
export function provenance() {
  const files = git('ls-files', '-co', '--exclude-standard', '-z', '--', ...paths)
    .split('\0')
    .filter(file => /\.(?:json|ts)$/.test(file))
    .sort();
  const sums = files.map(file => [file, sha(readFileSync(join(root, file)))] as const);
  // Keep different search implementations in the same ladder provided
  // the engine, chance, seat routing, anchors and observation contract match.
  const environment = sums.filter(
    ([file]) =>
      !file.startsWith('play/bot/') ||
      /\/(sim|random|policy|arena|anchors|choices|worker)\.ts$/.test(file),
  );
  return {
    commit: git('rev-parse', '--short=12', 'HEAD').trim(),
    dirty: !!git('status', '--porcelain', '--', ...paths),
    versions,
    source: sha(JSON.stringify(sums)),
    environment: sha(JSON.stringify([versions, environment])),
  };
}
export function ratingName(name: string, spec: Spec, source: string) {
  return isAnchor(spec)
    ? name
    : name +
        ' ' +
        spec.budget +
        'ms ' +
        (spec.timed ? 'timed' : 'work-' + spec.work) +
        ' @' +
        source.slice(0, 12);
}
