import { expect, test } from 'bun:test';
import { gzipSync } from 'node:zlib';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { ReplayError } from '../play/history/cache.ts';
import { nativeReviewLimit } from '../shared/types/replay-review.ts';
import { callOwner } from './owner/client.ts';
import { toolException } from './tools/results.ts';
import { dbEnabled, context, fixture } from './testing/fixture.ts';
import { recordingSchema, type Frame, type Replay } from '../shared/karabast/recording.ts';
import { companionReview } from '../server/lib/karabast-recordings/participantReview.ts';
import { gameResult } from '../server/db/schema/game_result.ts';
import { karabastRecording, replayObject } from '../server/db/schema/karabast_recording.ts';
import { digest } from '../server/lib/karabast-recordings/archive.ts';
import { replayIndicators, replayOperations } from '../server/lib/mcp/replays.ts';
import { statisticsOperations } from '../server/lib/mcp/statistics.ts';

function capture() {
  const initial: Frame = {
    phase: 'action',
    active: 'p1',
    initiative: 'p1',
    claimed: false,
    p1: { deck: 20, hand: 1, ready: 2, resources: 2 },
    p2: { deck: 20, hand: 4, ready: 2, resources: 2 },
    cards: [
      {
        ref: 'left',
        uid: 'home',
        owner: 'p1',
        player: 'p1',
        zone: 'base',
        kind: 'base',
        damage: 0,
        hp: 30,
      },
      {
        ref: 'right',
        uid: 'away',
        owner: 'p2',
        player: 'p2',
        zone: 'base',
        kind: 'base',
        damage: 0,
        hp: 30,
      },
      { ref: 'copy', uid: 'unit', owner: 'p1', player: 'p1', zone: 'hand', kind: 'unit' },
    ],
  };
  const cards = structuredClone(initial.cards);
  cards[2].zone = 'ground';
  const base = {
    gameId: crypto.randomUUID(),
    lobbyId: crypto.randomUUID(),
    seriesId: crypto.randomUUID(),
    gameNumber: 2,
    format: 'premier',
    startedAt: '2026-03-10T00:00:00Z',
    finishedAt: '2026-03-10T00:30:00Z',
    outcome: 'win',
    partial: false,
    match: { bestOf: 3, wins: 2, losses: 0, status: 'complete', outcome: 'win', reason: 'score' },
  };
  const step = { ...initial, at: base.startedAt, round: 2, roundSource: 'karabast', actions: [] };
  const recording = recordingSchema.parse({
    ...base,
    version: 2,
    deck: null,
    selection: null,
    mulligan: { decision: 'keep', original: ['unit'], replacement: null },
    sideboarding: { in: [{ uid: 'unit', code: 'SOR001', count: 1 }], out: [] },
    note: 'private annotation',
    bookmarks: [
      { sequence: 3, label: 'private label' },
      { sequence: 1, label: 'abandoned' },
    ],
    frames: [
      { ...step, sequence: 0 },
      {
        ...step,
        cards,
        sequence: 1,
        actions: [{ type: 'attack', source: 'copy', targets: ['right'], actor: 'p1' }],
      },
      { ...step, sequence: 2, undo: { kind: 'action', actor: 'p1', toSequence: 0 } },
      {
        ...step,
        cards,
        sequence: 3,
        actions: [{ type: 'play', source: 'copy', actor: 'p1', targets: [], paid: 2 }],
      },
    ],
  });
  if (recording.version !== 2) throw Error('wrong fixture');
  return {
    ...recording,
    cardIds: {
      unit: 'battlefield-marine',
      home: 'base',
      away: 'other-base',
      secret: 'opponent-secret',
    },
  };
}

test('Companion v1 and v2 mark gaps and undo, never expose labels, notes, identifiers or hidden cards', () => {
  const replay = capture();
  const review = companionReview(replay);
  expect(review.steps.map(s => s.position)).toEqual([0, 2, 3]);
  expect(review.steps.map(s => s.bookmark)).toEqual([false, false, true]);
  expect(companionReview(replay, 0).cards?.yourHand).toEqual(['battlefield-marine']);
  expect(review.steps.flatMap(s => s.events).map(e => e.kind)).toEqual([
    'initiative',
    'mulligan',
    'sideboard',
    'play',
  ]);
  for (const key of [
    replay.gameId,
    replay.lobbyId,
    'private label',
    'abandoned',
    'private annotation',
    'opponent-secret',
    'copy',
    'deckUids',
  ])
    expect(JSON.stringify(review)).not.toContain(key);
  const frames = replay.frames.map(({ phase, active, initiative, claimed, cards, p1, p2 }) => ({
    phase,
    active,
    initiative,
    claimed,
    cards,
    p1,
    p2,
  }));
  const legacy: Replay = {
    ...replay,
    version: 1,
    frames: [frames[0], frames[1], { ...frames[1], phase: 'regroup' }, frames[3]],
  };
  expect(companionReview(legacy).steps.at(-1)).toMatchObject({ round: 2, roundSource: 'inferred' });
  expect(companionReview({ ...legacy, partial: true }).steps[1].round).toBeNull();
  expect(companionReview({ ...replay, partial: true }).limitations.join(' ')).toContain(
    'Partial capture',
  );
  replay.frames[0].cards.push({
    ...replay.frames[0].cards[2],
    ref: 'priv',
    owner: 'p2',
    player: 'p2',
    uid: 'secret',
  });
  expect(JSON.stringify(companionReview(replay, 0))).not.toContain('opponent-secret');
});

test('very dense Companion captures mark partial analysis and still permit early position views', () => {
  const replay = capture();
  const frame = replay.frames[1];
  replay.frames = Array.from({ length: 60 }, (_, sequence) => ({
    ...frame,
    sequence,
    actions: Array(200).fill(frame.actions[0]),
  }));
  const review = companionReview(replay);
  expect(review.truncated).toBe(true);
  expect(review.steps.length).toBeLessThan(replay.frames.length);
  expect(review.limitations.join(' ')).toContain('watch link');
  expect(companionReview(replay, 1)).toMatchObject({ truncated: false, cards: { yourHand: [] } });
});

test('out-of-range positions skip reconstruction and busy workers return retryable advice through the owner service', async () => {
  const lobbyId = crypto.randomUUID();
  const replayId = 'crossfire:' + lobbyId;
  const iat = Math.floor(Date.now() / 1000);
  const ctx = {
    ...context(),
    grant: { resource: 'https://mcp.example/mcp', sid: crypto.randomUUID(), iat, exp: iat + 120 },
  };
  let attempts = 0;
  const [, timeline] = replayOperations(drizzle.mock(), {
    native: () => ({
      async list() {
        return [
          {
            lobbyId,
            gameId: crypto.randomUUID(),
            seat: 'p1',
            practice: false,
            playedAt: '2026-03-10T00:00:00Z',
            outcome: 'win',
            quality: 'complete',
            leaderCardId: null,
            opponentLeaderCardId: null,
            deckId: null,
            versionId: null,
          },
        ];
      },
      async review() {
        attempts++;
        throw new ReplayError('capacity');
      },
    }),
  });
  await expect(timeline.run({ replayId, position: nativeReviewLimit }, ctx)).rejects.toMatchObject({
    status: 413,
  });
  expect(attempts).toBe(0);
  const original = process.env.MCP_OPERATIONS_SECRET;
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const { input } = (await request.json()) as { input: unknown };
      try {
        return Response.json(await timeline.run(input, ctx));
      } catch (error) {
        const { message, status } = toolException(error).structuredContent;
        return Response.json({ message }, { status });
      }
    },
  });
  try {
    process.env.MCP_OPERATIONS_SECRET = crypto.randomUUID();
    const result = await callOwner(
      timeline.name,
      { replayId, position: nativeReviewLimit - 1 },
      { ...ctx, websiteOrigin: server.url.origin },
    ).catch(toolException);
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        status: 503,
        retryable: true,
        message: expect.stringContaining('watch link'),
      },
    });
    expect(attempts).toBe(1);
  } finally {
    server.stop(true);
    if (original === undefined) delete process.env.MCP_OPERATIONS_SECRET;
    else process.env.MCP_OPERATIONS_SECRET = original;
  }
});

test.skipIf(!dbEnabled)(
  'owner-only playback through a verified archive, seek, citations, withdrawal and unavailable payloads',
  () =>
    fixture(async tx => {
      const ctx = context('swubase');
      const replay = capture();
      const payload = gzipSync(JSON.stringify(replay));
      const [row] = await tx
        .insert(gameResult)
        .values({
          userId: ctx.actor.userId,
          gameId: replay.gameId,
          gameSource: 'karabast',
          isWinner: true,
          opponentLeaderCardId: 'vader',
          note: 'private result',
        })
        .returning();
      await tx.insert(karabastRecording).values({
        resultId: row.id,
        metadata: {
          version: 2,
          gameNumber: 2,
          partial: false,
          match: replay.match,
          seriesId: replay.seriesId,
        },
        playedAt: new Date(replay.startedAt),
        digest: digest(payload),
      });
      await tx.insert(replayObject).values({ resultId: row.id });
      let gets = 0;
      const deps = {
        native: () => undefined,
        archive: {
          async get() {
            gets++;
            return payload;
          },
          async put() {
            throw Error('unexpected write');
          },
          async remove() {
            throw Error('unexpected delete');
          },
        },
      };
      const [list, timeline, analyze] = replayOperations(tx, deps);
      const replayId = 'karabast:' + row.id;
      expect(
        await list.run(
          {
            source: 'karabast',
            opponentLeaderCardId: 'vader',
            from: '2026-03-10',
            to: '2026-03-10',
          },
          ctx,
        ),
      ).toMatchObject({
        replays: [
          {
            replayId,
            quality: 'complete',
            watchUrl: ctx.websiteOrigin + '/crossfire/karabast/' + row.id,
          },
        ],
      });
      await expect(list.run({ source: 'crossfire' }, ctx)).rejects.toMatchObject({ status: 404 });
      expect(await list.run({}, context())).toMatchObject({ total: 0 });
      await expect(analyze.run({ replayId }, context())).rejects.toMatchObject({ status: 404 });
      const noReplay = { ...ctx, actor: { ...ctx.actor, scopes: ['games:read'] } };
      await expect(timeline.run({ replayId }, noReplay)).rejects.toMatchObject({ status: 403 });
      const [games] = statisticsOperations(tx, 'https://mcp.example/mcp', replayIndicators(deps));
      expect(await games.run({}, ctx)).toMatchObject({ games: [{ replay: { replayId } }] });
      expect(JSON.stringify(await games.run({}, noReplay))).not.toContain(replayId);
      expect(gets).toBe(0);
      const temporary = new Error('storage service offline');
      const [, , offline] = replayOperations(tx, {
        ...deps,
        archive: {
          ...deps.archive,
          async get() {
            throw temporary;
          },
        },
      });
      await expect(offline.run({ replayId }, ctx)).rejects.toBe(temporary);
      expect(await timeline.run({ replayId, mode: 'bookmarks' }, ctx)).toMatchObject({
        positions: [{ position: 3 }],
      });
      expect(await timeline.run({ replayId, position: 0 }, ctx)).toMatchObject({
        cards: { yourHand: ['battlefield-marine'] },
      });
      await expect(timeline.run({ replayId, position: 1 }, ctx)).rejects.toMatchObject({
        status: 404,
      });
      const report = await analyze.run({ replayId }, ctx);
      expect(report).toMatchObject({ observed: { you: { play: 1, mulligan: 1, sideboard: 1 } } });
      expect((report as { findings: object[] }).findings.at(-1)).toMatchObject({
        kind: 'play',
        paid: 2,
        citation: { replayId, round: 2, position: 3 },
      });
      expect(JSON.stringify(report)).not.toContain('private');
      const { nextCursor } = (await timeline.run({ replayId, limit: 1 }, ctx)) as {
        nextCursor: string;
      };
      expect(await timeline.run({ replayId, limit: 1, cursor: nextCursor }, ctx)).toMatchObject({
        positions: [{ position: 2 }],
      });
      await expect(
        timeline.run({ replayId, cursor: nextCursor, mode: 'actions' }, ctx),
      ).rejects.toMatchObject({ status: 409 });
      await tx
        .update(karabastRecording)
        .set({ digest: 'corrupt' })
        .where(eq(karabastRecording.resultId, row.id));
      expect(await analyze.run({ replayId }, ctx)).toMatchObject({
        replay: { quality: 'unavailable', watchUrl: null },
        findings: [],
      });
      await tx.delete(gameResult).where(eq(gameResult.id, row.id));
      await expect(timeline.run({ replayId }, ctx)).rejects.toMatchObject({ status: 404 });
    }),
);
