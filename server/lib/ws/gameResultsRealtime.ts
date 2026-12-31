import type {
  GameResultsChanged,
  GameResultsScope,
} from '../../../shared/types/game-results-realtime.ts';
import type { WSContext } from 'hono/ws';
import { db } from '../../db';
import { gameResult, type GameResult } from '../../db/schema/game_result.ts';
import { teamDeck } from '../../db/schema/team_deck.ts';
import { teamMember } from '../../db/schema/team_member.ts';
import { and, eq, inArray } from 'drizzle-orm';

type GameResultSocket = WSContext;
type SocketKey = object;

type SocketState = {
  userId: string;
  teamIds: string[];
  roomIds: Set<string>;
};

const roomSocketKeys = new Map<string, Set<SocketKey>>();
const socketStates = new Map<SocketKey, SocketState>();
const socketsByKey = new Map<SocketKey, GameResultSocket>();
let activeSocketCount = 0;

const userRoom = (userId: string) => `user:${userId}`;
const teamRoom = (teamId: string) => `team:${teamId}`;

const getSocketKey = (ws: GameResultSocket): SocketKey => {
  if (ws.raw && typeof ws.raw === 'object') {
    return ws.raw as SocketKey;
  }

  return ws as unknown as SocketKey;
};

const addSocketToRoom = (roomId: string, socketKey: SocketKey) => {
  const socketKeys = roomSocketKeys.get(roomId);
  if (socketKeys) {
    socketKeys.add(socketKey);
    return;
  }

  roomSocketKeys.set(roomId, new Set([socketKey]));
};

const removeSocketFromRoom = (roomId: string, socketKey: SocketKey) => {
  const socketKeys = roomSocketKeys.get(roomId);
  if (!socketKeys) {
    return;
  }

  socketKeys.delete(socketKey);
  if (socketKeys.size === 0) {
    roomSocketKeys.delete(roomId);
  }
};

const removeSocketEverywhere = (socketKey: SocketKey) => {
  const state = socketStates.get(socketKey);
  if (!state) {
    return false;
  }

  state.roomIds.forEach(roomId => removeSocketFromRoom(roomId, socketKey));
  socketStates.delete(socketKey);
  socketsByKey.delete(socketKey);
  activeSocketCount = Math.max(0, activeSocketCount - 1);
  return true;
};

const isSocketOpen = (ws: GameResultSocket) => {
  const raw = ws.raw as { readyState?: number } | undefined;
  const readyState = typeof raw?.readyState === 'number' ? raw.readyState : ws.readyState;
  return readyState === 1;
};

const shouldRemoveSocket = (ws: GameResultSocket) => {
  const raw = ws.raw as { readyState?: number } | undefined;
  const readyState = typeof raw?.readyState === 'number' ? raw.readyState : ws.readyState;
  return readyState === 2 || readyState === 3;
};

const safeSend = (socketKey: SocketKey, payload: string) => {
  const ws = socketsByKey.get(socketKey);
  if (!ws) {
    removeSocketEverywhere(socketKey);
    return false;
  }

  if (!isSocketOpen(ws)) {
    if (shouldRemoveSocket(ws)) {
      removeSocketEverywhere(socketKey);
    }
    return false;
  }

  try {
    ws.send(payload);
    return true;
  } catch {
    removeSocketEverywhere(socketKey);
    return false;
  }
};

const collectSocketKeysForRooms = (roomIds: string[]) => {
  const socketKeys = new Set<SocketKey>();

  roomIds.forEach(roomId => {
    const room = roomSocketKeys.get(roomId);
    if (!room) {
      return;
    }

    room.forEach(socketKey => socketKeys.add(socketKey));
  });

  return socketKeys;
};

export const getUserTeamIdsForRealtime = async (userId: string) => {
  const rows = await db
    .select({ teamId: teamMember.teamId })
    .from(teamMember)
    .where(eq(teamMember.userId, userId));

  return rows.map(row => row.teamId);
};

export const registerGameResultSocket = (
  ws: GameResultSocket,
  params: {
    userId: string;
    teamIds: string[];
  },
) => {
  const socketKey = getSocketKey(ws);

  removeSocketEverywhere(socketKey);

  const roomIds = new Set<string>([userRoom(params.userId), ...params.teamIds.map(teamRoom)]);

  roomIds.forEach(roomId => addSocketToRoom(roomId, socketKey));
  socketsByKey.set(socketKey, ws);
  socketStates.set(socketKey, {
    userId: params.userId,
    teamIds: [...params.teamIds],
    roomIds,
  });

  activeSocketCount += 1;
};

export const unregisterGameResultSocket = (ws: GameResultSocket) => {
  removeSocketEverywhere(getSocketKey(ws));
};

export const hasActiveGameResultSockets = () => activeSocketCount > 0;

// Send only a refresh signal. The API rechecks membership and redacts private
// data. A result row can contain a personal note, even on a native retry.
export const publishGameResultUpserts = async (results: Pick<GameResult, 'id' | 'userId'>[]) => {
  if (!results.length || !hasActiveGameResultSockets()) return;
  for (const userId of new Set(results.map(r => r.userId))) invalidateGameResultSockets({ userId });
  const ids = results.flatMap(r => (r.id ? [r.id] : []));
  if (!ids.length) return;
  const teams = await db
    .selectDistinct({ teamId: teamMember.teamId })
    .from(gameResult)
    .innerJoin(teamMember, eq(teamMember.userId, gameResult.userId))
    .innerJoin(
      teamDeck,
      and(eq(teamDeck.teamId, teamMember.teamId), eq(teamDeck.deckId, gameResult.deckId)),
    )
    .where(and(inArray(gameResult.id, ids), eq(gameResult.statisticsScope, 'standard')));
  for (const { teamId } of teams) invalidateGameResultSockets({ teamId });
};

/** Empty scope means a LISTEN reconnect gap: each socket refetches its own scope. */
export function invalidateGameResultSockets(scope?: GameResultsScope) {
  if (!scope) {
    for (const [key, state] of socketStates) {
      safeSend(
        key,
        JSON.stringify({ type: 'game_results.connected', data: { userId: state.userId } }),
      );
    }
    return;
  }
  const keys = collectSocketKeysForRooms([
    scope.userId ? userRoom(scope.userId) : teamRoom(scope.teamId!),
  ]);
  const event: GameResultsChanged = {
    type: 'game_results.changed',
    scope,
  };
  const payload = JSON.stringify(event);
  for (const key of keys) safeSend(key, payload);
}
