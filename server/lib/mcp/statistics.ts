import { z } from 'zod';
import { and, eq, inArray } from 'drizzle-orm';
import { deck } from '../../db/schema/deck.ts';
import { team } from '../../db/schema/team.ts';
import { teamMember } from '../../db/schema/team_member.ts';
import { deckReadAccess } from '../decks/deckFolderAccess.ts';
import type { Database } from '../creators/types.ts';
import {
  deckStatsTool,
  gameStatsTool,
  listGamesTool,
  myTeamsTool,
  teamStatsTool,
} from '../../../mcp/owner/statistics.ts';
import { createWorkspaceTools, type PersonalDataset } from '../../../mcp/workspace.ts';
import { pager, pageRows, readSnapshot } from '../../../mcp/data.ts';
import { inputHash } from '../../../mcp/articles/receipts.ts';
import { versionById } from '../../../mcp/decks.ts';
import { ToolFailure } from '../../../mcp/tools/results.ts';
import type { ToolContext } from '../../../mcp/tools/definition.ts';
import { bindOperation } from './operations.ts';
import { counterReport, counters } from './gameCounters.ts';
import { games, monthStamp, type Result } from './gameRecords.ts';

function groupBy(rows: Result[], key: (r: Result) => string | null) {
  const groups = new Map<string | null, Result[]>();
  for (const row of rows) {
    const id = key(row);
    const group = groups.get(id) ?? [];
    group.push(row);
    groups.set(id, group);
  }
  return groups;
}
const record = (values: (string | null)[]) => {
  const wins = values.filter(x => x === 'win').length,
    losses = values.filter(x => x === 'loss').length,
    draws = values.filter(x => x === 'draw').length;
  const played = wins + losses + draws;
  return { played, wins, losses, draws, winRate: played ? wins / played : null };
};
function summary(rows: Result[]) {
  const matches = [...new Map(rows.map(({ data }) => [data.matchKey, data.match])).values()];
  return {
    games: record(rows.map(r => r.data.outcome)),
    matches: {
      ...record(matches.map(m => m.outcome)),
      inProgress: matches.filter(m => m.status === 'in-progress').length,
      abandoned: matches.filter(m => m.status === 'abandoned').length,
      inferred: matches.filter(m => m.basis === 'game-counts').length,
    },
  };
}
type Period = 'day' | 'week' | 'month';
function bucket(iso: string, period: Period) {
  if (period !== 'week') return iso.slice(0, period === 'day' ? 10 : 7);
  const date = new Date(iso);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}
// Do not turn a team aggregate into an individual's result history.
const largeEnough = (rows: Result[]) =>
  new Set(rows.map(r => r.row.userId)).size >= 2 &&
  new Set(rows.map(r => JSON.stringify([r.data.source, r.row.gameId]))).size >= 3;
function breakdown(rows: Result[], key: (r: Result) => string | null, team = false) {
  return [...groupBy(rows, key)]
    .filter(([, group]) => !team || largeEnough(group))
    .map(([value, group]) => ({ value, gameShare: group.length / rows.length, ...summary(group) }));
}
function report(rows: Result[], period: Period, team = false) {
  const split = (key: (r: Result['data']) => string | null) =>
    breakdown(rows, r => key(r.data), team);
  return {
    period,
    ...summary(rows),
    definitions:
      'Win rate is wins / (wins + losses + draws). Each matching perspective counts once per group. Match groups overlap when a match spans several groups. Weeks start Monday UTC. Practice and excluded results are omitted.',
    trends: split(d => bucket(d.playedAt, period)),
    source: split(d => d.source),
    format: split(d => d.format),
    leader: split(d => d.leaderCardId),
    base: split(d => d.baseCardKey),
    opponentLeader: split(d => d.opponentLeaderCardId),
    opponentBase: split(d => d.opponentBaseCardKey),
    matchups: split(d => JSON.stringify([d.leaderCardId, d.opponentLeaderCardId])).map(
      ({ value, ...v }) => {
        const [leaderCardId, opponentLeaderCardId] = JSON.parse(value!);
        return { leaderCardId, opponentLeaderCardId, ...v };
      },
    ),
    initiative: split(d => (d.initiative == null ? null : d.initiative ? 'first' : 'second')),
    mulligan: split(d => (d.mulligan == null ? null : d.mulligan ? 'redraw' : 'keep')),
    stage: split(d => d.stage),
  };
}
function distinctMatches(results: Result[]) {
  // Two Companion captures may have different browser-local series IDs.
  // Merge perspectives with a common game or a common source match ID.
  const groups = new Map<string, Set<string>>();
  const members = new Map<string, Set<string>>();
  for (const { data, row } of results) {
    const ids = [data.matchKey, JSON.stringify([data.source, 'game', row.gameId])];
    if (row.matchId) ids.push(JSON.stringify([data.source, 'match', row.matchId]));
    const shared = ids
      .map(id => groups.get(id))
      .filter(s => !!s)
      .sort((a, b) => b.size - a.size);
    const group = shared[0] ?? new Set<string>();
    for (const other of shared)
      if (other !== group)
        for (const id of other) {
          groups.set(id, group);
          group.add(id);
        }
    for (const id of ids) {
      group.add(id);
      groups.set(id, group);
    }
    members.set(data.matchKey, new Set([row.userId]));
  }
  const counts = [...new Set(groups.values())].map(
    ids => new Set([...ids].flatMap(id => [...(members.get(id) ?? [])])).size,
  );
  return { distinctMatches: counts.length, intraTeamMatches: counts.filter(n => n > 1).length };
}

const personalDataset: PersonalDataset = {
  stamp: monthStamp,
  rows: async (tx, { actor }, { month, includeCounters }) => {
    const from = month + '-01';
    const date = new Date(from + 'T00:00:00Z');
    date.setUTCMonth(date.getUTCMonth() + 1, 0);
    const { results } = await games(tx, actor.userId, {
      from,
      to: date.toISOString().slice(0, 10),
    });
    const counts = includeCounters ? await counters(tx, actor.userId, results) : undefined;
    return results.map(({ data, row }) => ({
      ...data,
      metricVersion: 1,
      counters: counts?.get(row.id),
    }));
  },
};
const teamFields = {
  teamId: team.id,
  shortcut: team.shortcut,
  name: team.name,
  role: teamMember.role,
};

export type ReplayIndicator = (
  db: Database,
  ctx: ToolContext,
  rows: Result[],
) => Promise<Map<string, object>>;
export function statisticsOperations(db: Database, resource: string, indicators?: ReplayIndicator) {
  const [, manifest, page] = createWorkspaceTools(db, resource, personalDataset);
  return [
    bindOperation(listGamesTool, ({ cursor, limit, ...filters }, ctx) =>
      readSnapshot(db, async tx => {
        const { results, excluded } = await games(tx, ctx.actor.userId, filters);
        const position = pager(
          ctx.actor,
          ['games', filters, inputHash(results.map(r => r.data))],
          cursor,
        );
        const { items, ...info } = pageRows(results, limit, position);
        const links =
          indicators && ctx.actor.scopes.includes('replays:read')
            ? await indicators(tx, ctx, items)
            : null;
        return {
          ...info,
          excluded,
          games: items.map(({ data, row }) => ({
            ...data,
            replay: links ? (links.get(row.id) ?? null) : undefined,
          })),
        };
      }),
    ),
    bindOperation(gameStatsTool, ({ period, ...filters }, ctx) =>
      readSnapshot(db, async tx => {
        const { results, excluded } = await games(tx, ctx.actor.userId, filters);
        return { excluded, ...report(results, period) };
      }),
    ),
    bindOperation(deckStatsTool, ({ deckId, versionId, cardIds, ...filters }, ctx) =>
      readSnapshot(db, async tx => {
        const ref = await versionById(tx, deckId);
        const [parent] = await tx
          .select({ id: deck.id })
          .from(deck)
          .where(and(eq(deck.id, ref?.deckId ?? deckId), deckReadAccess(ctx.actor.userId)));
        if (!parent) throw new ToolFailure('Deck not available.', 404);
        if (
          versionId &&
          ((ref && ref.id !== versionId) ||
            (await versionById(tx, versionId))?.deckId !== parent.id)
        )
          throw new ToolFailure('Version not available for this deck.', 404);
        const { results, excluded } = await games(tx, ctx.actor.userId, {
          ...filters,
          deckId: parent.id,
          versionId: versionId ?? ref?.id,
        });
        const data = await counters(tx, ctx.actor.userId, results);
        const versions = [...groupBy(results, r => r.data.versionId)].map(([versionId, rows]) => ({
          versionId,
          ...summary(rows),
          matchups: breakdown(rows, r => r.data.opponentLeaderCardId),
          stage: breakdown(rows, r => r.data.stage),
          counters: counterReport(data, rows, cardIds),
        }));
        return {
          deckId: parent.id,
          excluded,
          ...summary(results),
          versions,
          definitions:
            'Null version is unknown. Rows count games with a recorded card or round. Copies count observed deck inclusion where available. Each metric has its own measured game count. Missing fields are unknown. Reported counters take precedence. Companion observations require a complete, eligible recording. Round zero is setup.',
        };
      }),
    ),
    bindOperation(myTeamsTool, ({ cursor, limit }, ctx) =>
      readSnapshot(db, async tx => {
        const rows = await tx
          .select(teamFields)
          .from(teamMember)
          .innerJoin(team, eq(teamMember.teamId, team.id))
          .where(eq(teamMember.userId, ctx.actor.userId))
          .orderBy(team.name, team.id)
          .limit(1001);
        if (rows.length > 1000) throw new ToolFailure('Too many team memberships.', 413);
        const { items, ...info } = pageRows(rows, limit, pager(ctx.actor, ['teams', rows], cursor));
        return { ...info, teams: items };
      }),
    ),
    bindOperation(teamStatsTool, ({ team: identifier, period, ...filters }, ctx) =>
      readSnapshot(db, async tx => {
        const userId = ctx.actor.userId;
        const [membership] = await tx
          .select(teamFields)
          .from(teamMember)
          .innerJoin(team, eq(teamMember.teamId, team.id))
          .where(
            and(
              eq(teamMember.userId, userId),
              z.guid().safeParse(identifier).success
                ? eq(team.id, identifier)
                : eq(team.shortcut, identifier),
            ),
          );
        if (!membership) throw new ToolFailure('Team not available.', 404);
        const { results } = await games(tx, userId, filters, membership.teamId);
        const privacy =
          'Groups need at least two contributors and three distinct games. Only currently linked decks and current members qualify.';
        if (!largeEnough(results)) return { team: membership, privacy, suppressed: true };
        const linked = [...new Set(results.flatMap(r => (r.data.deckId ? [r.data.deckId] : [])))];
        const visible = new Set(
          (
            await tx
              .select({ id: deck.id })
              .from(deck)
              .where(and(inArray(deck.id, linked), deckReadAccess(userId)))
          ).map(d => d.id),
        );
        return {
          team: membership,
          privacy,
          suppressed: false,
          ...distinctMatches(results),
          perspectives: report(results, period, true),
          decks: breakdown(
            results.filter(r => visible.has(r.data.deckId!)),
            r => r.data.deckId,
            true,
          ),
        };
      }),
    ),
    bindOperation(manifest, manifest.execute),
    bindOperation(page, page.execute),
  ] as const;
}
