import { readSignals, type GameFeed } from './signals.ts';
import type {
  Composition,
  Signals,
  Frame,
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
  users: { id: string; minDeckSize?: number; deck?: LobbyDeck }[];
  winHistory: {
    gamesToWinMode: string;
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

// Keep a single prior projection to identify cards removed by the current action.
export function observer(emit: (value: Observation) => void) {
  let lobby: Extract<Observation, { kind: 'score' }> | undefined;
  let mine: string | undefined;
  let deck: Composition | null = null;
  let previous: { id: string; frame: Frame } | undefined;
  return (wire: string) => {
    for (const packet of wire.split('\x1e')) {
      if (!packet.startsWith('42["gamestate",') && !packet.startsWith('42["lobbystate",')) continue;
      try {
        const [event, data] = JSON.parse(packet.slice(2));
        if (event === 'lobbystate') {
          const state: Lobby = data;
          if (state.id !== lobby?.lobbyId) {
            lobby = undefined;
            mine = undefined;
            deck = null;
            previous = undefined;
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
        const frame = board(game, me, opponent);
        const signals = readSignals(
          game,
          frame,
          previous?.id === game.id ? previous.frame : undefined,
          me.id,
          opponent.id,
        );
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
      } catch {
        // A malformed or newer packet must never interrupt the game.
      }
    }
  };
}
