import type { PlayedDecks } from './karabastDecks.ts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { cardUidToCardId } from '../../../shared/lib/cardUidToCardId.ts';
import type { DeckTransaction } from '../decks/deckEditing.ts';
import { gameResult } from '../../db/schema/game_result.ts';
import {
  karabastLobbyMatch,
  type IntegrationGameData,
  type NewKarabastLobbyMatch,
} from '../../db/schema/integration.ts';
import { normalizeKarabastDeckId, type IntegrationGameDataContent } from './karabastGameData.ts';
import type { KarabastCardIdResolver } from './resolveKarabastCardId.ts';

export type KarabastResolvedMatchIds = Record<number, string>;

export type KarabastLobbyMatchIdentity = {
  playerIndex: number;
  userId: string;
  lobbyId: string;
  deckId: string | null;
  deckVersionId?: string | null;
  opponentVersionId?: string | null;
  opponentLeaderCardId: string | null;
  opponentBaseCardKey: string | null;
  lookupKey: string;
  lookupKeys: string[];
};

type KarabastLobbyMatchResolutionRow = {
  lookupKey: string;
  matchId: string;
  userId: string;
};

type KarabastLobbyMatchLookupKeyIdentity = Pick<
  KarabastLobbyMatchIdentity,
  | 'lobbyId'
  | 'userId'
  | 'deckId'
  | 'deckVersionId'
  | 'opponentVersionId'
  | 'opponentLeaderCardId'
  | 'opponentBaseCardKey'
>;

export const buildKarabastLobbyMatchLookupKey = (identity: KarabastLobbyMatchLookupKeyIdentity) => {
  // Both linked rows must change keys together when only one player switches
  // versions. Otherwise the unchanged player's match ID wins the PK conflict.
  const versioned = identity.deckVersionId || identity.opponentVersionId;
  return JSON.stringify([
    versioned ? 'karabast-lobby-match/v2' : 'karabast-lobby-match/v1',
    identity.lobbyId,
    identity.userId,
    identity.deckId,
    ...(versioned ? [identity.deckVersionId ?? null, identity.opponentVersionId ?? null] : []),
    identity.opponentLeaderCardId,
    identity.opponentBaseCardKey,
  ]);
};

export const getKarabastLobbyMatchIdentities = (
  integrationData: IntegrationGameData,
  resolveKarabastCardId: KarabastCardIdResolver = cardUidToCardId,
  decks?: PlayedDecks,
): KarabastLobbyMatchIdentity[] => {
  const data = integrationData.data as IntegrationGameDataContent;
  const players = data.players || [];
  const userIds = [integrationData.userId1, integrationData.userId2];

  const identities: KarabastLobbyMatchIdentity[] = [];

  for (let index = 0; index < players.length && index < 2; index++) {
    const player = players[index];
    const userId = userIds[index];

    if (!player || !userId) {
      continue;
    }

    const opponentIndex = index === 0 ? 1 : 0;
    const opponent = players[opponentIndex];

    const identity: KarabastLobbyMatchIdentity = {
      playerIndex: index,
      userId,
      lobbyId: integrationData.lobbyId,
      deckId: decks
        ? (decks[index]?.deckId ?? null)
        : normalizeKarabastDeckId(player.data?.deck?.id),
      deckVersionId: decks?.[index]?.deckVersionId,
      opponentVersionId: decks?.[opponentIndex]?.deckVersionId,
      opponentLeaderCardId: resolveKarabastCardId(opponent?.data?.leader),
      opponentBaseCardKey: resolveKarabastCardId(opponent?.data?.base, true),
      lookupKey: '',
      lookupKeys: [],
    };

    identity.lookupKey = buildKarabastLobbyMatchLookupKey(identity);
    identity.lookupKeys = [identity.lookupKey];
    // Also recognize pre-version keys for the originally submitted ID.
    if (identity.deckVersionId || identity.opponentVersionId)
      identity.lookupKeys.push(
        buildKarabastLobbyMatchLookupKey({
          ...identity,
          deckId: normalizeKarabastDeckId(player.data?.deck?.id),
          deckVersionId: null,
          opponentVersionId: null,
        }),
      );
    identities.push(identity);
  }

  return identities;
};

export const addLegacyKarabastLobbyMatchLookupKeys = (
  identities: KarabastLobbyMatchIdentity[],
  legacyIdentities: KarabastLobbyMatchIdentity[],
): KarabastLobbyMatchIdentity[] => {
  const legacyByPlayerIndex = new Map(
    legacyIdentities.map(identity => [identity.playerIndex, identity]),
  );

  return identities.map(identity => {
    const legacyIdentity = legacyByPlayerIndex.get(identity.playerIndex);
    const lookupKeys = [
      ...new Set([...identity.lookupKeys, ...(legacyIdentity?.lookupKeys ?? [])]),
    ];
    return {
      ...identity,
      lookupKeys,
    };
  });
};

const assertSingleResolvedMatchId = (
  identities: KarabastLobbyMatchIdentity[],
  rows: KarabastLobbyMatchResolutionRow[],
  lobbyId: string,
  resolvedMatchId?: string,
) => {
  const matchIds = [...new Set(rows.map(row => row.matchId))];

  if (matchIds.length > 1) {
    throw new Error(
      `Conflicting Karabast match mappings found for lobby ${lobbyId}: ${matchIds.join(', ')}`,
    );
  }

  const rowsByLookupKey = new Map(rows.map(row => [row.lookupKey, row.matchId]));
  const rowsByMatchUserKey = new Map(
    rows.map(row => [`${row.matchId}:${row.userId}`, row.matchId]),
  );
  const resolvedMatchIdsByLookupKey = new Map<string, string>();

  identities.forEach(identity => {
    const lookupMatchId = identity.lookupKeys
      .map(lookupKey => rowsByLookupKey.get(lookupKey))
      .find(Boolean);
    if (lookupMatchId) {
      resolvedMatchIdsByLookupKey.set(identity.lookupKey, lookupMatchId);
      return;
    }

    const matchUserMatchId = resolvedMatchId
      ? rowsByMatchUserKey.get(`${resolvedMatchId}:${identity.userId}`)
      : undefined;
    if (matchUserMatchId) {
      resolvedMatchIdsByLookupKey.set(identity.lookupKey, matchUserMatchId);
      return;
    }

    throw new Error(
      `Missing Karabast match mapping for lobby ${lobbyId}, player index ${identity.playerIndex}`,
    );
  });

  return resolvedMatchIdsByLookupKey;
};

export const resolveKarabastLobbyMatchIds = async (
  tx: DeckTransaction,
  integrationData: IntegrationGameData,
  resolveKarabastCardId: KarabastCardIdResolver,
  decks: PlayedDecks,
): Promise<KarabastResolvedMatchIds> => {
  const identities = addLegacyKarabastLobbyMatchLookupKeys(
    getKarabastLobbyMatchIdentities(integrationData, resolveKarabastCardId, decks),
    getKarabastLobbyMatchIdentities(integrationData, cardUidToCardId, decks),
  );

  if (identities.length === 0) {
    return {};
  }

  const lookupKeys = [...new Set(identities.flatMap(identity => identity.lookupKeys))];
  const userIds = [...new Set(identities.map(identity => identity.userId))];

  const selectRows = async (matchId?: string) => {
    const whereClause = matchId
      ? and(
          eq(karabastLobbyMatch.lobbyId, integrationData.lobbyId),
          eq(karabastLobbyMatch.matchId, matchId),
          inArray(karabastLobbyMatch.userId, userIds),
        )
      : inArray(karabastLobbyMatch.lookupKey, lookupKeys);

    return tx
      .select({
        lookupKey: karabastLobbyMatch.lookupKey,
        matchId: karabastLobbyMatch.matchId,
        userId: karabastLobbyMatch.userId,
      })
      .from(karabastLobbyMatch)
      .where(whereClause);
  };

  // A retry is identified by the game, even if a player used a deck from
  // another site. Restrict it to a recognized player's actual lobby mapping.
  const [prior] = await tx
    .select({ matchId: karabastLobbyMatch.matchId })
    .from(gameResult)
    .innerJoin(
      karabastLobbyMatch,
      and(
        eq(karabastLobbyMatch.userId, gameResult.userId),
        eq(karabastLobbyMatch.lobbyId, integrationData.lobbyId),
        sql`${karabastLobbyMatch.matchId}::text = ${gameResult.matchId}`,
      ),
    )
    .where(
      and(
        inArray(gameResult.userId, userIds),
        eq(gameResult.gameId, integrationData.gameId),
        eq(gameResult.gameSource, 'karabast'),
      ),
    )
    .orderBy(gameResult.createdAt, gameResult.id)
    .limit(1);
  let rows = await selectRows(prior?.matchId);
  const existingMatchIds = [...new Set(rows.map(row => row.matchId))];

  if (existingMatchIds.length > 1) {
    throw new Error(
      `Conflicting Karabast match mappings already exist for lobby ${integrationData.lobbyId}: ${existingMatchIds.join(', ')}`,
    );
  }

  const resolvedMatchId = existingMatchIds[0] ?? crypto.randomUUID();
  const existingLookupKeys = new Set(rows.map(row => row.lookupKey));
  const mappedUsers = new Set(rows.map(row => row.userId));
  const now = new Date().toISOString();

  // Promote an old unversioned mapping once under the same advisory lock.
  // Leaving the old key in place would collapse every later version into it.
  for (const identity of identities) {
    const legacy = identity.lookupKeys.find(
      key => existingLookupKeys.has(key) && key.startsWith('["karabast-lobby-match/v1",'),
    );
    if (!legacy || (!identity.deckVersionId && !identity.opponentVersionId)) continue;
    await tx
      .update(karabastLobbyMatch)
      .set({
        lookupKey: identity.lookupKey,
        deckId: identity.deckId,
        deckVersionId: identity.deckVersionId,
        updatedAt: now,
      })
      .where(eq(karabastLobbyMatch.lookupKey, legacy));
  }

  const missing = identities.filter(identity => !mappedUsers.has(identity.userId));
  // A player linking late may already have the same key in a later match.
  // Keep that mapping intact. Index the new row by the retried game in
  // this case, so both players still belong to the original match.
  const reserved = new Set(
    prior && missing.length ? (await selectRows()).map(row => row.lookupKey) : [],
  );
  const missingRows: NewKarabastLobbyMatch[] = missing.map(identity => ({
    matchId: resolvedMatchId,
    userId: identity.userId,
    lobbyId: identity.lobbyId,
    deckId: identity.deckId,
    deckVersionId: identity.deckVersionId,
    opponentLeaderCardId: identity.opponentLeaderCardId,
    opponentBaseCardKey: identity.opponentBaseCardKey,
    lookupKey: reserved.has(identity.lookupKey)
      ? JSON.stringify([
          'karabast-lobby-match/retry',
          integrationData.lobbyId,
          identity.userId,
          integrationData.gameId,
        ])
      : identity.lookupKey,
    createdAt: now,
    updatedAt: now,
  }));

  if (missingRows.length > 0) {
    await tx.insert(karabastLobbyMatch).values(missingRows).onConflictDoNothing();

    rows = await selectRows(resolvedMatchId);
  }

  const rowsByLookupKey = assertSingleResolvedMatchId(
    identities,
    rows,
    integrationData.lobbyId,
    resolvedMatchId,
  );

  const resolvedMatchIds: KarabastResolvedMatchIds = {};
  identities.forEach(identity => {
    const matchId = rowsByLookupKey.get(identity.lookupKey);
    if (!matchId) {
      throw new Error(
        `Missing resolved Karabast match ID for lobby ${integrationData.lobbyId}, player index ${identity.playerIndex}`,
      );
    }

    resolvedMatchIds[identity.playerIndex] = matchId;
  });

  return resolvedMatchIds;
};
