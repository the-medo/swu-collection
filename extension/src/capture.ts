import { CardCounter } from '../../shared/karabast/observations.ts';
import { recordPosition } from './positions.ts';
import { readSignals, round, type GameFeed } from './signals.ts';
import type {
  GameSummary,
  Composition,
  Signals,
  Frame,
  Position,
  RecordedCard,
  Recording,
  Seat,
} from '../../shared/karabast/recording.ts';

// Describe only the fields used from the game client. The bridge validates the
// resulting projection again in the isolated extension world.
interface Card {
  uuid?: string;
  id?: string;
  type?: string;
  ownerId?: string;
  controllerId?: string;
  parentCardId?: string;
  upgrades?: Card[];
  capturedUnits?: Card[];
  hp?: number;
  power?: number;
  exhausted?: boolean;
  damage?: number;
  sentinel?: boolean;
}
interface Player {
  id: string;
  name: string;
  hasInitiative: boolean;
  isActionPhaseActivePlayer: boolean;
  base: Card;
  leaders: Card[];
  numCardsInDeck: number;
  availableResources: number;
  cardPiles: Record<string, Card[]>;
  credits?: Card[];
  forceToken?: { active: boolean; uuid?: string };
}
interface Game extends GameFeed {
  id: string;
  format: string;
  players: Record<string, Player>;
  phase: Frame['phase'];
  playerUpdate: string;
  winners: string[];
  initiativeClaimed: boolean;
}
interface Entry {
  internalName: string;
  id: string;
  count: number;
}
interface LobbyDeck {
  leader: Entry;
  secondLeader?: Entry;
  base: Entry;
  deck: Entry[];
  sideboard: Entry[];
}

function composition(value?: LobbyDeck): Composition | null {
  if (
    !value?.leader ||
    !value.base ||
    !Array.isArray(value.deck) ||
    !value.deck.length ||
    !Array.isArray(value.sideboard)
  )
    return null;
  const rows = [
    value.leader,
    value.base,
    ...(value.secondLeader ? [value.secondLeader] : []),
    ...value.deck,
    ...value.sideboard,
  ];
  if (rows.some(c => !c?.internalName || !c.id || !Number.isInteger(c.count) || c.count < 1))
    return null;
  const entry = (c: Entry) => ({ uid: c.internalName, code: c.id, count: c.count });
  const list = (cards: Entry[]) => cards.map(entry).sort((a, b) => a.code.localeCompare(b.code));
  return {
    leader: entry(value.leader),
    secondLeader: value.secondLeader ? entry(value.secondLeader) : undefined,
    base: entry(value.base),
    main: list(value.deck),
    sideboard: list(value.sideboard),
  };
}

interface Lobby {
  id: string;
  rematchRequest?: { initiator: string } | null;
  users: { id: string; minDeckSize?: number; deck?: LobbyDeck }[];
  winHistory: {
    gamesToWinMode: string;
    lastWinnerId?: string;
    currentGameNumber?: number;
    winsPerPlayer?: Record<string, number>;
    setEndResult?: { endedReason: string; concedingPlayerId?: string; timeoutPlayerId?: string };
  };
}

function board(game: Game, me: Player, opponent: Player): Frame {
  const seat = (id: string) => (id === me.id ? 'p1' : 'p2');
  const cards = new Map<string, RecordedCard>();
  const supplies = (player: Player, side: Seat) => {
    const piles = player.cardPiles;
    const add = (value: Card, zone: RecordedCard['zone'], parent?: string) => {
      if (!value?.uuid || !value.id || cards.has(value.uuid)) return;
      const type = value.type?.toLowerCase() ?? '';
      const kind =
        type === 'tokencard'
          ? 'player-token'
          : zone === 'base'
            ? value === player.base
              ? 'base'
              : 'leader'
            : type.includes('upgrade')
              ? 'upgrade'
              : type === 'event'
                ? 'event'
                : 'unit';
      const link = parent ?? value.parentCardId;
      cards.set(value.uuid, {
        ref: value.uuid,
        uid: value.id,
        kind,
        zone,
        owner: value.ownerId ? seat(value.ownerId) : side,
        player: value.controllerId ? seat(value.controllerId) : side,
        leader: type.includes('leader') || undefined,
        token: type.startsWith('token') || undefined,
        hp: value.hp ?? undefined,
        power: value.power ?? undefined,
        damage: value.damage || undefined,
        exhausted: value.exhausted || undefined,
        sentinel: value.sentinel || undefined,
        attachedTo: kind === 'upgrade' ? link : undefined,
        capturedBy: zone === 'captured' ? link : undefined,
      });
      for (const child of value.upgrades ?? []) add(child, zone, value.uuid);
      for (const child of value.capturedUnits ?? []) add(child, 'captured', value.uuid);
    };
    add(player.base, 'base');
    for (const credit of player.credits ?? [])
      add({ uuid: credit.uuid, id: 'credit', type: 'tokenCard' }, 'resources');
    if (player.forceToken?.active)
      add({ uuid: player.forceToken.uuid, id: 'the-force', type: 'tokenCard' }, 'base');
    for (const card of piles.groundArena ?? []) add(card, 'ground');
    for (const card of piles.spaceArena ?? []) add(card, 'space');
    for (const card of player.leaders ?? []) {
      if (!card.type || card.type === 'leader') add(card, 'base');
    }
    for (const card of piles.discard ?? []) add(card, 'discard');
    for (const card of piles.capturedZone ?? []) add(card, 'captured');
    if (side === 'p1') {
      for (const card of piles.hand ?? []) add(card, 'hand');
      for (const card of piles.resources ?? []) add(card, 'resources');
    }
    return {
      hand: piles.hand?.length ?? 0,
      resources: piles.resources?.length ?? 0,
      deck: player.numCardsInDeck ?? 0,
      ready: player.availableResources ?? 0,
    };
  };
  return {
    phase: game.phase ?? 'setup',
    initiative: me.hasInitiative ? 'p1' : opponent.hasInitiative ? 'p2' : null,
    claimed: !!game.initiativeClaimed,
    active: me.isActionPhaseActivePlayer ? 'p1' : opponent.isActionPhaseActivePlayer ? 'p2' : null,
    p1: supplies(me, 'p1'),
    p2: supplies(opponent, 'p2'),
    cards: Array.from(cards.values()),
  };
}

export type Observation =
  | {
      kind: 'board';
      gameId: string;
      lobbyId: string;
      format: string;
      deck: Composition | null;
      signals: Signals;
      frame: Frame;
      outcome: Recording['outcome'] | null;
      gameNumber: number;
      match: Recording['match'];
    }
  | { kind: 'score'; lobbyId: string; gameNumber: number; match: Recording['match'] };

function score(lobby: Lobby, mine: string, other: string): Recording['match'] {
  const history = lobby.winHistory;
  const end = history.setEndResult;
  const wins = history.winsPerPlayer?.[mine] ?? 0;
  const losses = history.winsPerPlayer?.[other] ?? 0;
  const result = {
    bestOf: history.gamesToWinMode === 'bestOfThree' ? (3 as const) : (1 as const),
    wins,
    losses,
  };
  if (end?.endedReason === 'bothPlayersLobbyTimeout')
    return { ...result, status: 'abandoned', reason: 'abandoned', outcome: null };
  const loser = end?.concedingPlayerId ?? end?.timeoutPlayerId;
  if (loser)
    return {
      ...result,
      status: 'complete',
      reason: 'forfeit',
      outcome: loser === mine ? 'loss' : 'win',
    };
  if (wins === 2 || losses === 2)
    return { ...result, status: 'complete', reason: 'score', outcome: wins === 2 ? 'win' : 'loss' };
  return { ...result, status: 'in-progress', reason: null, outcome: null };
}

export type SummaryObservation = Pick<
  GameSummary,
  | 'gameId'
  | 'lobbyId'
  | 'gameNumber'
  | 'format'
  | 'match'
  | 'deck'
  | 'leader'
  | 'base'
  | 'opponentLeader'
  | 'opponentBase'
  | 'cardMetrics'
> & {
  kind: 'summary';
  outcome: Recording['outcome'] | null;
  phase: Frame['phase'];
  round?: number;
  lobbyFallback?: boolean;
};

// Recover the round even when the board is unusable or the counter is absent.
function announcedRound(game: GameFeed) {
  const number = round(game.roundNumber);
  if (number) return number;
  if (!Array.isArray(game.newMessages)) return;
  for (const entry of game.newMessages.slice().reverse()) {
    const raw = entry?.message;
    if (!raw || typeof raw !== 'object' || !('alert' in raw)) continue;
    const alert = raw.alert;
    if (
      !alert ||
      typeof alert !== 'object' ||
      !('message' in alert) ||
      !Array.isArray(alert.message)
    )
      continue;
    const text = alert.message.filter(p => typeof p === 'string').join('');
    const match =
      /^Round: (\d+) - (?:Additional )?(?:Action|Regroup) Phase/i.exec(text) ??
      /^ has rolled back to .*phase \(round (\d+)\)/i.exec(text);
    if (match) return round(Number(match[1]));
  }
}

// Keep a single prior projection to identify cards removed by the current action.
export function observer(
  emit: (value: Observation) => void,
  options?: {
    summary: (value: SummaryObservation) => void;
    resultsOnly: boolean;
  },
) {
  let latest: SummaryObservation | undefined;
  let epoch: number | undefined;
  let lastWinner: string | undefined;
  let rematchRequested = false;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    clearTimeout(fallback);
    fallback = undefined;
  }
  let lobby: Extract<Observation, { kind: 'score' }> | undefined;
  let mine: string | undefined;
  let deck: Composition | null = null;
  let previous: { id: string; frame: Frame } | undefined;
  // Results-only mode retains one position in this tab for comparisons.
  // Only the aggregate counters leave the tab, and only at game end.
  let counting: { counter: CardCounter; last?: Position } | undefined;
  function read(wire: string) {
    for (const packet of wire.split('\x1e')) {
      if (!packet.startsWith('42["gamestate",') && !packet.startsWith('42["lobbystate",')) continue;
      try {
        const [event, data] = JSON.parse(packet.slice(2));
        if (event === 'lobbystate') {
          const state: Lobby = data;
          if (state.id !== lobby?.lobbyId) {
            cancel();
            latest = undefined;
            lastWinner = undefined;
            rematchRequested = false;
            lobby = undefined;
            mine = undefined;
            deck = null;
            previous = undefined;
            counting = undefined;
          }
          // Only the player receives their own deck validation properties.
          const player = state.users.find(u => u.minDeckSize !== undefined);
          mine = player?.id;
          deck = composition(player?.deck);
          if (!mine || !state.winHistory || state.users.length > 2) continue;
          const other =
            state.users.find(u => u.id !== mine)?.id ??
            Object.keys(state.winHistory.winsPerPlayer ?? {}).find(id => id !== mine);
          if (!other) continue;
          lobby = {
            kind: 'score',
            lobbyId: state.id,
            gameNumber: state.winHistory.currentGameNumber ?? 1,
            match: score(state, mine, other),
          };
          emit(lobby);
          // Karabast sends the lobby score just before the winning board.
          // Only a new winner in a live, identified game can settle it.
          const winner = state.winHistory.lastWinnerId;
          // Bo1 retains lastWinnerId across rematches. A new rematch
          // request is accepted by Karabast only after play has ended.
          const initiator = state.rematchRequest?.initiator;
          const requested = initiator === mine || initiator === other;
          const freshEnd = winner !== lastWinner || (requested && !rematchRequested);
          rematchRequested = requested;
          if (!winner) cancel();
          if (
            options &&
            winner &&
            freshEnd &&
            latest &&
            !latest.outcome &&
            latest.lobbyId === state.id &&
            latest.match.bestOf === 1 &&
            lobby.match.bestOf === 1 &&
            (winner === 'draw' || winner === mine || winner === other)
          ) {
            const outcome = winner === 'draw' ? 'draw' : winner === mine ? 'win' : 'loss';
            const gameId = latest.gameId;
            cancel();
            fallback = setTimeout(() => {
              if (latest?.gameId === gameId && !latest.outcome)
                options.summary({ ...latest, outcome, lobbyFallback: true });
            }, 750);
          }
          lastWinner = winner;
          continue;
        }
        const game: Game = data;
        if (!lobby || !mine || !game.players?.[mine] || Object.keys(game.players).length !== 2)
          continue;
        const me = game.players[mine];
        const opponent = Object.values(game.players).find(p => p.id !== mine)!;
        if (game.playerUpdate !== me.name || !me.base || !opponent.base) continue;
        const outcome = !game.winners?.length
          ? null
          : game.winners.length > 1
            ? 'draw'
            : game.winners.includes(me.name)
              ? 'win'
              : 'loss';
        if (latest?.gameId !== game.id || outcome) cancel();
        if (options && me.base.id && opponent.base.id) {
          const prior = latest?.gameId === game.id ? latest : undefined;
          const phase =
            game.phase === 'action' || game.phase === 'regroup' || game.phase === 'setup'
              ? game.phase
              : (prior?.phase ?? 'setup');
          const rollback =
            prior &&
            epoch !== undefined &&
            game.animationEpoch !== undefined &&
            game.animationEpoch > epoch;
          epoch = game.animationEpoch;
          // Even if a frame fails replay validation, the next packet can
          // omit its round. Do not carry a later round across an undo.
          const inferred =
            phase === 'setup'
              ? 1
              : rollback
                ? undefined
                : prior?.phase === 'regroup' && phase === 'action' && prior.round
                  ? round(prior.round + 1)
                  : prior?.round;
          const info: SummaryObservation = {
            ...lobby,
            kind: 'summary',
            gameId: game.id,
            format: game.format,
            deck,
            leader: me.leaders?.[0]?.id ?? deck?.leader.uid ?? null,
            base: me.base.id,
            opponentLeader: opponent.leaders?.[0]?.id ?? null,
            opponentBase: opponent.base.id,
            phase,
            round: announcedRound(game) ?? inferred,
            outcome,
          };
          latest = info;
          if (options.resultsOnly && !prior)
            counting =
              game.phase === 'setup' && !me.cardPiles.resources?.length
                ? { counter: new CardCounter() }
                : undefined;
        } else if (options?.resultsOnly) continue;
        try {
          const state = counting;
          if (options?.resultsOnly) {
            // Unless this update succeeds, omit totals and still send the result.
            counting = undefined;
            if (!state) continue;
          }
          const frame = board(game, me, opponent);
          const signals = readSignals(
            game,
            frame,
            state?.last ?? (previous?.id === game.id ? previous.frame : undefined),
            me.id,
            opponent.id,
          );
          if (state) {
            // There is no saved history to roll back in results-only mode.
            const { last, counter } = state;
            const { position, partial, changed } = recordPosition(
              last ? [last] : [],
              frame,
              signals,
              new Date().toISOString(),
              !!outcome,
            );
            if (!partial && !position.undo) {
              counter.observe(last, position);
              if (!changed && last) position.actions = last.actions;
              counting = { counter, last: position };
              if (outcome && latest)
                latest.cardMetrics = counter.totals(deck?.main.map(c => c.uid));
            }
            continue;
          }
          previous = { id: game.id, frame };
          emit({
            ...lobby,
            kind: 'board',
            gameId: game.id,
            format: game.format,
            deck,
            signals,
            frame,
            outcome,
          });
        } finally {
          // A malformed frame, oversized bridge event or future card type
          // must not take its separately validated winner down with it.
          if (
            (options?.resultsOnly || outcome) &&
            latest?.gameId === game.id &&
            latest.outcome === outcome
          )
            options?.summary(latest);
        }
      } catch {
        // A malformed or newer packet must never interrupt the game.
      }
    }
  }
  return Object.assign(read, {
    cancel,
    setResultsOnly(value: boolean) {
      // Preserve the lobby handshake when a player changes the replay setting.
      previous = undefined;
      counting = undefined;
      if (options) options.resultsOnly = value;
    },
  });
}
