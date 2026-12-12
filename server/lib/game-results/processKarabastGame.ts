import { sql } from 'drizzle-orm';
import { db } from '../../db';
import type { IntegrationGameData } from '../../db/schema/integration.ts';
import { resolvePlayedDecks } from './karabastDecks.ts';
import { createKarabastCardIdResolver } from './resolveKarabastCardId.ts';
import { resolveKarabastLobbyMatchIds } from './resolveKarabastLobbyMatchIds.ts';
import { transformKarabastGameDataToGameResults } from './transformKarabastGameDataToGameResults.ts';
import { notifyGameResultUpserts, writeGameResults } from './upsertGameResults.ts';

export const KARABAST_LOBBY_MATCH_LOCK_NAMESPACE = 28461;

export async function processKarabastGame(
  record: IntegrationGameData,
  { writeResults = true } = {},
) {
  const resolveCard = await createKarabastCardIdResolver();
  const { rows, results, resolvedMatchIds } = await db.transaction(async tx => {
    // A duplicate must see both the lobby mapping and its game results before
    // it resolves either player's deck, even when only one token still works.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(${KARABAST_LOBBY_MATCH_LOCK_NAMESPACE}, hashtext(${record.lobbyId}))`,
    );
    const decks = await resolvePlayedDecks(record, tx);
    const resolvedMatchIds = await resolveKarabastLobbyMatchIds(tx, record, resolveCard, decks);
    const results = await transformKarabastGameDataToGameResults(
      record,
      resolvedMatchIds,
      resolveCard,
      decks,
    );
    const rows = writeResults ? await writeGameResults(tx, results) : [];
    return { rows, results, resolvedMatchIds };
  });
  await notifyGameResultUpserts(rows);
  return { results, resolvedMatchIds };
}
