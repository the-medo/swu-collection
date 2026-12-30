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
import type { Move, Policy } from '../eval/policy.ts';
import { FailedPlays, paymentKey } from '../retries.ts';
import type { options } from '../moves.ts';
import type { profile } from '../profile.ts';

export const baseline = '7a2c326eb4b760a497863c4e7b7c9730ba790513';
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

// The historical agent cannot consume a retry mask. Narrow its sampled
// root *before* running its unmodified search, then restore menu positions
// for the host. A first attempt always sees the full original menu.
export function guardBaseline(policy: Policy, menu: typeof options, plan: typeof profile): Policy {
  return {
    name: policy.name,
    create(setup) {
      const agent = policy.create(setup);
      const retries = new FailedPlays(setup.seat);
      const ctx = {
        seat: setup.seat,
        profile: plan(setup.own),
        names: [],
        avoid: new Set<string>(),
      };
      return {
        sample: agent.sample,
        observe(v) {
          retries.observe(v);
          agent.observe?.(v);
        },
        acted(v, m) {
          retries.acted(v, m);
          agent.acted?.(v, m);
        },
        decide(turn) {
          if (!retries.pending && !retries.avoid.size) return agent.decide(turn);
          let indices: number[] | undefined;
          let picks: number[] | undefined;
          let inspected = false;
          const answer = agent.decide({
            ...turn,
            sample(rng) {
              const s = turn.sample!(rng);
              const d = s.execution.decision!;
              // Raising the minimum can itself produce new selections.
              // Enumerate the pin's completions *after* this constraint.
              if (
                d.selection?.min === 0 &&
                d.options.length === 1 &&
                retries.avoid.has(paymentKey(d.options[0]!.intent.kind, { option: 0, picks: [] }))
              )
                d.selection.min = 1;
              if (!inspected) {
                inspected = true;
                const all = menu(s, ctx);
                const legal = all.filter(
                  c => !retries.avoid.has(paymentKey(c.intent.kind, c.move)),
                );
                if (!legal.length) throw new Error('Empty pinned payment menu');
                retries.offer(legal.map(c => c.move));
                if (all.length === legal.length) return s;
                indices = d.options.flatMap((_, i) =>
                  legal.some(c => c.move.option === i) ? [i] : [],
                );
                const removed = all.filter(
                  c => !legal.includes(c) && indices!.includes(c.move.option),
                );
                if (removed.length) {
                  // A hole inside the selection set cannot be represented
                  // by min/max. Keep the pin's highest ranked legal payment.
                  indices = [legal[0]!.move.option];
                  picks = legal[0]!.move.picks;
                }
              }
              if (!indices) return s;
              d.options = indices.map(i => d.options[i]!);
              if (picks) {
                const q = d.selection!;
                q.cards = picks.map(i => q.cards[i]!);
                q.min = q.max = picks.length;
              }
              return s;
            },
          });
          if (!indices) return answer;
          const subset = picks;
          const restore = (m: Move) => ({
            ...m,
            option: indices![m.option]!,
            picks: subset ? m.picks.map(i => subset[i]!) : m.picks,
          });
          return {
            ...answer,
            move: restore(answer.move),
            policy: answer.policy.map(x => ({ ...x, move: restore(x.move) })),
            reason: 'failed play excluded',
          };
        },
      };
    },
  };
}

export function original(): typeof searchPolicy {
  if (!ready) prepareBaseline();
  const load = (name: string) => require(join(directory, 'bot', name + '.ts'));
  return (...args) =>
    guardBaseline(
      load('agent').searchPolicy(...args),
      load('moves').options,
      load('profile').profile,
    );
}
