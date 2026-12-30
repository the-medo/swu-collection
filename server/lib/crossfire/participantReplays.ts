import { isDeepStrictEqual } from 'node:util';
import type { Sql } from 'postgres';
import { loadGameVersions } from '../../../play/storage/card-bundles.ts';
import { ReplayService } from '../../../play/history/replay-service.ts';
import { ReplayError } from '../../../play/history/cache.ts';
import type { ParticipantReview } from '../../../shared/types/replay-review.ts';
import { requireConnection, type ConnectionGrant } from './connections.ts';
import { requireSession, type Principal } from './lobbies.ts';

type NativeFilter = {
  from?: string;
  to?: string;
  includePractice?: boolean;
  gameIds?: string[];
  lobbyId?: string;
  deckId?: string;
  versionId?: string;
  opponentLeaderCardId?: string;
  outcome?: 'win' | 'loss' | 'draw';
};
type HistoryRow = {
  lobbyId: string;
  gameId: string;
  seat: 'p1' | 'p2';
  ended: Date;
  practice: boolean;
  deckId: string | null;
  versionId: string | null;
  leaderCardId: string | null;
  opponentLeaderCardId: string | null;
  outcome: 'win' | 'loss' | 'draw';
  status: 'ended' | 'finalized';
  archived: boolean;
  versions: unknown;
  lobbyVersions: unknown;
};
export type NativeSummary = Omit<
  HistoryRow,
  'versions' | 'lobbyVersions' | 'archived' | 'status' | 'ended'
> & {
  playedAt: string;
  quality: 'complete' | 'pending' | 'incompatible' | 'unavailable';
};

/** Account-only history. The main API already owns the Crossfire admission
 * checks. Do not issue connection tickets, join an active game or use a
 * spectator's access. Private reconstruction stays in an isolated worker. */
export class ParticipantReplays {
  private worker?: ReplayService;
  private active = 0;
  constructor(
    private readonly sql: Sql,
    private readonly databaseUrl: string,
  ) {}
  async list(principal: Principal, f: NativeFilter): Promise<NativeSummary[]> {
    return this.sql.begin('read only', async tx => {
      await requireSession(tx, principal);
      await tx`set local statement_timeout='5s'`;
      const rows = await tx<HistoryRow[]>`SELECT l.id AS "lobbyId",g.id AS "gameId",p.seat,
        g.ended_at AS ended, g.status, g.versions,l.versions AS "lobbyVersions",
        g.provenance IS NOT NULL AS practice, r.deck_id AS "deckId",r.deck_version_id AS "versionId",
        r.leader_card_id AS "leaderCardId",r.opponent_leader_card_id AS "opponentLeaderCardId",
        CASE WHEN g.summary#>>'{result,winner}' IS NULL THEN 'draw'
          WHEN g.summary#>>'{result,winner}'=p.seat THEN 'win' ELSE 'loss' END AS outcome,
        EXISTS(SELECT 1 FROM play.journal_history h WHERE h.game_id=g.id) AS archived
        FROM play.participants p JOIN play.lobbies l ON l.id=p.lobby_id
        JOIN play.games g ON g.id=l.game_id
        LEFT JOIN public.game_result r ON r.game_id='crossfire:'||g.id AND r.user_id=p.user_id AND r.game_source='crossfire'
        WHERE p.user_id=${principal.userId} AND l.status='started' AND g.status IN ('ended','finalized')
        AND g.ended_at IS NOT NULL AND g.summary IS NOT NULL
        ${f.includePractice ? tx`` : tx`AND g.provenance IS NULL`}
        ${f.from ? tx`AND g.ended_at>=${f.from + 'T00:00:00Z'}::timestamptz` : tx``}
        ${f.to ? tx`AND g.ended_at<${f.to + 'T00:00:00Z'}::timestamptz + interval '24 hours'` : tx``}
        ${f.deckId ? tx`AND r.deck_id=${f.deckId}` : tx``}
        ${f.versionId ? tx`AND r.deck_version_id=${f.versionId}` : tx``}
        ${f.opponentLeaderCardId ? tx`AND r.opponent_leader_card_id=${f.opponentLeaderCardId}` : tx``}
        ${f.gameIds ? tx`AND g.id=ANY(${f.gameIds})` : tx``}
        ${f.lobbyId ? tx`AND l.id=${f.lobbyId}` : tx``}
        ORDER BY g.ended_at DESC,l.id LIMIT 2001`;
      if (rows.length > 2000) throw new ReplayError('capacity');
      const items: NativeSummary[] = [];
      const compatible = new Map<string, boolean>();
      for (const row of rows) {
        const { versions, lobbyVersions, archived, ended, status, ...summary } = row;
        if (f.outcome && f.outcome !== row.outcome) continue;
        const key = JSON.stringify(versions);
        if (!compatible.has(key)) compatible.set(key, await loadGameVersions(tx, versions));
        const quality =
          !compatible.get(key) || !isDeepStrictEqual(versions, lobbyVersions)
            ? 'incompatible'
            : status === 'ended'
              ? 'pending'
              : archived
                ? 'complete'
                : 'unavailable';
        items.push({ ...summary, playedAt: ended.toISOString(), quality });
      }
      return items;
    });
  }

  async review(
    principal: Principal,
    item: NativeSummary,
    position?: number,
  ): Promise<ParticipantReview> {
    if (this.active >= 2) throw new ReplayError('capacity');
    const grant: ConnectionGrant = {
      ...principal,
      purpose: 'replay',
      role: 'player',
      seat: item.seat,
      connectionEpoch: 0,
      gameId: item.gameId,
      lobbyId: item.lobbyId,
    };
    const check = () =>
      this.sql.begin('read only', async tx => {
        await requireConnection(tx, grant);
        const [sealed] =
          await tx`SELECT id FROM play.games WHERE id=${item.gameId} AND status='finalized'`;
        if (!sealed) throw new ReplayError('position');
      });
    this.active++;
    try {
      await check();
      const marks = await this
        .sql`SELECT position FROM play.bookmarks WHERE game_id=${item.gameId} AND user_id=${principal.userId} LIMIT 300`;
      this.worker ??= new ReplayService(this.databaseUrl, {
        maxGames: 3,
        maxBytes: 96 * 1024 * 1024,
        maxLoads: 2,
        idleMs: 60_000,
      });
      const result = await this.worker.review(item.gameId, {
        seat: item.seat,
        bookmarks: marks.map(m => String(m.position)),
        position,
      });
      await check();
      return result;
    } finally {
      this.active--;
    }
  }
  async stop() {
    await this.worker?.stop();
    this.worker = undefined;
  }
}
