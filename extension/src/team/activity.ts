import type { Activity } from '../../../shared/karabast/team.ts';

type User = {
  id: string;
  minDeckSize?: number;
  deck?: { leader?: { internalName: string }; base?: { internalName: string } };
};
type History = {
  gamesToWinMode: string;
  currentGameNumber?: number;
  winsPerPlayer?: Record<string, number>;
  setEndResult?: { endedReason: string };
};
type Lobby = {
  id: string;
  users: User[];
  winHistory: History;
  gameFormat: string;
  isPrivate: boolean;
  gameOngoing: boolean;
  gameType: string;
  lobbyOwnerId: string;
  connectionLink?: string;
  spectateLink?: string;
  settings?: { allowSpectators?: boolean };
};
type Game = {
  playerUpdate: string;
  players: Record<string, { name: string; leaders?: { id: string }[]; base?: { id: string } }>;
  format: string;
  roundNumber?: number;
  winners?: string[];
};
type Details = Extract<Activity, { state: 'playing' }>['details'];
export type Signal = {
  playing: boolean;
  finished: boolean;
  details?: Details;
  spectateLobbyId?: string;
  privateLobby?: { id: string; owner: boolean; bestOf: 1 | 3; format: string; joined: boolean };
};

const origins = ['https://karabast.net', 'https://www.karabast.net'];

function privateLobby(lobby: Lobby, player: User, bestOf: 1 | 3): Signal['privateLobby'] {
  if (
    lobby.gameOngoing ||
    lobby.isPrivate !== true ||
    lobby.gameType !== 'privateLobby' ||
    !origins.some(origin => lobby.connectionLink === origin + '/lobby?lobbyId=' + lobby.id)
  )
    return;
  return {
    id: lobby.id,
    owner: lobby.lobbyOwnerId === player.id,
    bestOf,
    format: lobby.gameFormat,
    joined: lobby.users.length === 2,
  };
}

// On direct join, the native lobby can load before the account check. Keep
// only its confirmation during startup. No deck or raw packet is retained.
export function guestHandshake(packet: string, id: string) {
  try {
    const lobby: Lobby = JSON.parse(packet.slice(2))[1];
    if (lobby.id !== id || lobby.users.length !== 2) return;
    const player = lobby.users.find(p => p.minDeckSize !== undefined);
    if (!player || player.id === lobby.lobbyOwnerId) return;
    const mode = lobby.winHistory.gamesToWinMode;
    if (mode === 'bestOfThree' || mode === 'bestOfOne')
      return privateLobby(lobby, player, mode === 'bestOfThree' ? 3 : 1);
  } catch {
    /* Unknown updates are ignored. */
  }
}

// A separate, minimal projection for online players who have recording disabled.
// Never copy the packet, account, hand, opponent or link into the event.
export function teamObserver(emit: (value: Signal) => void) {
  let mine: string | undefined,
    lobbyId: string | undefined,
    details: Details,
    allowsSpectators = false,
    liveGame = false,
    finished = false;
  let last = '';
  function read(wire: string) {
    for (const packet of wire.split('\x1e')) {
      if (!packet.startsWith('42["lobbystate",') && !packet.startsWith('42["gamestate",')) continue;
      try {
        const [event, data] = JSON.parse(packet.slice(2));
        let signal: Signal;
        if (event === 'lobbystate') {
          const lobby: Lobby = data;
          const player = lobby.users?.find(p => p.minDeckSize !== undefined);
          const h = lobby.winHistory;
          const bestOf =
            h?.gamesToWinMode === 'bestOfThree' ? 3 : h?.gamesToWinMode === 'bestOfOne' ? 1 : null;
          if (!player || lobby.users.length > 2 || !bestOf) {
            // Drop any previous offer immediately if we can no longer
            // identify the player or the game format.
            mine = lobbyId = details = undefined;
            allowsSpectators = liveGame = finished = false;
            last = '';
            emit({ playing: false, finished: false });
            continue;
          }
          allowsSpectators =
            lobby.gameOngoing === true &&
            lobby.users.length === 2 &&
            lobby.settings?.allowSpectators === true &&
            origins.some(origin => lobby.spectateLink === origin + '/spectate?lobbyId=' + lobby.id);
          if (
            lobbyId !== lobby.id ||
            !lobby.gameOngoing ||
            (lobby.winHistory.currentGameNumber ?? 1) !== details?.game
          )
            liveGame = false;
          if (lobbyId !== lobby.id) {
            details = undefined;
            finished = false;
          }
          mine = player.id;
          lobbyId = lobby.id;
          const game = h.currentGameNumber ?? 1;
          if (bestOf === 3)
            finished =
              !!h.setEndResult?.endedReason ||
              Object.values(h.winsPerPlayer ?? {}).some(n => n >= 2);
          details = {
            bestOf,
            game,
            format: lobby.gameFormat || 'premier',
            leader: player.deck?.leader?.internalName,
            base: player.deck?.base?.internalName,
            round: details?.game === game ? details.round : undefined,
          };
          signal = {
            playing: !finished && (lobby.gameOngoing || (bestOf === 3 && game > 1)),
            finished,
            details,
          };
          signal.privateLobby = privateLobby(lobby, player, bestOf);
        } else {
          const game: Game = data;
          const me = mine && game.players?.[mine];
          if (!me || me.name !== game.playerUpdate || !details) continue;
          // A Bo3 can be in progress while the individual game has ended.
          // Wait for a live player update, including after sideboarding.
          liveGame = !game.winners?.length;
          if (details.bestOf === 1) finished = !liveGame;
          else if (liveGame) finished = false;
          details = {
            ...details,
            format: game.format || details.format,
            round: game.roundNumber || details.round,
            leader: me.leaders?.[0]?.id ?? details.leader,
            base: me.base?.id ?? details.base,
          };
          signal = { playing: !finished, finished, details };
        }
        if (allowsSpectators && liveGame && signal.playing && !finished)
          signal.spectateLobbyId = lobbyId;
        const key = JSON.stringify(signal);
        if (key !== last) {
          last = key;
          emit(signal);
        }
      } catch {
        /* Unknown updates must not affect the native game. */
      }
    }
  }
  return Object.assign(read, {
    reset: () => {
      last = '';
    },
  });
}
