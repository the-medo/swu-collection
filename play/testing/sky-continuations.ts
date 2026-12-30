import type { ContinuationCase } from './continuations.ts';
import { attack, choose, ids, play, position, resources, scenario, use } from './ic27-helpers.ts';
import { accept, mode, sky } from './sky-helpers.ts';

export function skyContinuations(): ContinuationCase[] {
  const cases: ContinuationCase[] = [];
  {
    const p = position('sky-purge');
    p.players[0].ground = [{ card: sky(257), ref: 'osha' }];
    p.players[0].discard = [{ card: ids.marine }];
    p.players[1].discard = [{ card: ids.marine, ref: 'enemy' }];
    const g = scenario(p);
    const state = attack(g.state, g.refs.osha!);
    cases.push({
      name: p.gameId,
      description: 'Osha purges the opposing copy of a card in both discard piles',
      state,
      input: choose(state, 'accept-effect', [g.refs.enemy!]),
    });
  }
  {
    const p = position('sky-rey-inherit');
    p.players[0].leader = { card: sky(14), ref: 'rey' };
    p.players[0].resources = resources(7);
    p.players[0].discard = [
      { card: sky(67), ref: 'luke' },
      { card: sky(165), ref: 'mace' },
    ];
    p.players[1].ground = [{ card: ids.consular, ref: 'enemy' }];
    const g = scenario(p);
    const state = accept(use(g.state, g.refs.rey!, 'deploy'), g.refs.luke!);
    cases.push({
      name: p.gameId,
      description: 'Rey uses an inherited When Played ability that can inherit again',
      state,
      input: choose(state, 'accept-effect', [g.refs.mace!]),
    });
  }
  {
    const p = position('sky-combat-stat');
    p.players[0].leader = { card: sky(3), deployedAs: 'unit' };
    p.players[0].ground = [{ card: ids.consular, ref: 'attacker', damage: 1 }];
    p.players[1].ground = [{ card: ids.consular, ref: 'defender', damage: 2 }];
    p.attachments = [{ unit: 'defender', card: sky(53), owner: 'bob' }];
    const g = scenario(p);
    const state = mode(attack(g.state, g.refs.attacker!, g.refs.defender!), 'remaining-hp');
    cases.push({
      name: p.gameId,
      description: 'The defender chooses remaining HP after the attacker has chosen',
      state,
      input: choose(state, i => i.kind === 'choose-mode' && i.mode === 'remaining-hp'),
    });
  }
  {
    const p = position('sky-bolster');
    p.players[0].resources = resources(8);
    p.players[0].ground = [{ card: sky(195) }];
    p.players[0].hand = [{ card: ids.marine, ref: 'friend' }];
    p.players[1].ground = [{ card: ids.marine }];
    const g = scenario(p);
    const state = play(g.state, g.refs.friend!);
    cases.push({
      name: p.gameId,
      description: 'An optional Bolster ability preserves the exact entrant and a defeat trigger',
      state,
      input: choose(state, 'accept-effect'),
    });
  }
  {
    const p = position('sky-next-event');
    p.players[0].resources = resources(10);
    p.players[0].hand = [{ card: sky(115), ref: 'rose' }];
    p.players[1].resources = resources(8);
    p.players[1].ground = [{ card: ids.marine }];
    p.players[1].hand = [{ card: sky(139), ref: 'bash' }];
    const g = scenario(p);
    const state = play(g.state, g.refs.rose!);
    cases.push({
      name: p.gameId,
      description: 'Rose removes the next event ability while the event still costs resources',
      state,
      input: choose(state, i => i.kind === 'play' && i.card === g.refs.bash),
    });
  }
  {
    const p = position('sky-inherit-several');
    p.players[0].resources = resources(4).map(c => ({ ...c, exhausted: true }));
    p.players[0].discard = [
      { card: sky(194), ref: 'first' },
      { card: sky(194), ref: 'second' },
    ];
    p.players[0].ground = [{ card: sky(194), ref: 'shu' }];
    const g = scenario(p);
    const state = accept(attack(g.state, g.refs.shu!), g.refs.first!, g.refs.second!);
    cases.push({
      name: p.gameId,
      description: 'Shu Mai has purged two cards and must ready one resource for each',
      state,
      input: choose(state, 'accept-effect', [state.players.alice!.resources[0]!]),
    });
  }
  return cases;
}
