import {
  processKarabastGame,
  KARABAST_LOBBY_MATCH_LOCK_NAMESPACE,
} from '../game-results/processKarabastGame.ts';
import { buildKarabastLobbyMatchLookupKey } from '../game-results/resolveKarabastLobbyMatchIds.ts';
import { test, expect } from 'bun:test';
import { Hono } from 'hono';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { AuthExtension } from '../../auth/auth.ts';
import { db } from '../../db';
import { user } from '../../db/schema/auth-schema.ts';
import { deck } from '../../db/schema/deck.ts';
import { cardPools } from '../../db/schema/card_pool.ts';
import { deckCard } from '../../db/schema/deck_card.ts';
import { deckVersion, deckVersionCard } from '../../db/schema/deck_version.ts';
import { team } from '../../db/schema/team.ts';
import { teamsRoute } from '../../routes/teams.ts';
import { teamMember } from '../../db/schema/team_member.ts';
import { gameResult } from '../../db/schema/game_result.ts';
import {
  integrationGameData,
  type IntegrationGameData,
  karabastLobbyMatch,
  userIntegration,
} from '../../db/schema/integration.ts';
import { deckRoute } from '../../routes/deck.ts';
import { integrationRoute } from '../../routes/integration.ts';
import { gameResultGetRoute } from '../../routes/game-results/get.ts';
import { patchTeamMember } from '../teams/membership.ts';
import { resolvePlayedDeck } from '../game-results/karabastDecks.ts';
import { migrateVersionCard } from './migrateVersionCard.ts';
import { refreshImportedDeckForUser } from './importDeck.ts';
import { deleteDecksOwnedByUser } from './deleteDecks.ts';
import { deckHistory, versionDiff } from './deckHistory.ts';

const enabled = process.env.SWUBASE_DECK_HISTORY_DB_TEST === '1';
if (enabled) {
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== '127.0.0.1' || !url.pathname.startsWith('/swubase_'))
    throw new Error('Deck history tests require an isolated worktree database.');
}

async function playGame(record: IntegrationGameData) {
  return (await processKarabastGame(record)).resolvedMatchIds;
}

async function fixture() {
  const owner = crypto.randomUUID(),
    editor = crypto.randomUUID(),
    id = crypto.randomUUID(),
    teamId = crypto.randomUUID();
  const ids = [owner, editor];
  await db.insert(user).values(
    ids.map(id => ({
      id,
      name: id,
      displayName: id,
      email: id + '@invalid.local',
      emailVerified: false,
      currency: 'USD',
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  );
  await db.insert(team).values({ id: teamId, name: 'History team' });
  await db.insert(teamMember).values([
    { teamId, userId: owner },
    { teamId, userId: editor, role: 'owner' },
  ]);
  await db.insert(deck).values({ id, userId: owner, format: 1, name: 'First list', public: 2 });
  await db.insert(deckCard).values(
    [1, 2, 3].map(board => ({
      deckId: id,
      board,
      cardId: 'test-' + board,
      quantity: board,
      note: 'note',
    })),
  );

  const request = (viewer?: string) => {
    const app = new Hono<AuthExtension>()
      .use('*', async (c, next) => {
        c.set(
          'user',
          viewer ? ({ id: viewer } as NonNullable<AuthExtension['Variables']['user']>) : null,
        );
        await next();
      })
      .route('/deck', deckRoute)
      .route('/teams', teamsRoute)
      .route('/integration', integrationRoute)
      .route('/results', gameResultGetRoute);
    return (path: string, method = 'GET', body?: unknown) =>
      app.request(path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
  };
  const author = request(owner);
  const history = () => deckHistory(id, owner, 10, 0);
  const saveInput = async () => {
    const h = await history();
    return {
      expectedUpdatedAt: h.updatedAt,
      expectedVersionId: h.entries[0]?.id ?? null,
      changeNote: 'My changes',
    };
  };
  const put = (board: number, quantity: number, note?: string) =>
    author('/deck/' + id + '/card', 'PUT', {
      id: { deckId: id, cardId: 'test-' + board, board },
      data: { quantity, note },
    });
  const cleanup = async () => {
    await db.delete(integrationGameData).where(inArray(integrationGameData.userId1, ids));
    await db.delete(team).where(eq(team.id, teamId));
    const decks = await db.select({ id: deck.id }).from(deck).where(inArray(deck.userId, ids));
    if (decks.length)
      await deleteDecksOwnedByUser(
        owner,
        decks.map(row => row.id),
      );
    await db.delete(user).where(inArray(user.id, ids));
  };
  return {
    id,
    owner,
    editor,
    author,
    member: request(editor),
    anon: request(),
    teamId,
    history,
    put,
    saveInput,
    cleanup,
  };
}

test.skipIf(!enabled)(
  'links freeze on save, compare notes and removals, exclude maybes and serialize stale saves',
  async () => {
    const { id, owner, author, anon, history, saveInput, put, cleanup } = await fixture();
    try {
      const path = '/deck/' + id + '/versions';
      expect((await history()).entries).toEqual([]);
      const input = await saveInput();
      expect((await anon(path, 'POST', input)).status).toBe(401);
      expect((await author(path, 'POST', {})).status).toBe(400);
      const saves = await Promise.all([author(path, 'POST', input), author(path, 'POST', input)]);
      expect(saves.map(r => r.status).sort()).toEqual([201, 409]);
      const [open, first] = (await history()).entries;
      expect(first.automatic).toBe(false);
      expect(first.number).toBe(1);
      expect(first.diff).toBeNull();
      expect(open.number).toBe(2);
      expect(open.savedAt).toBeNull();
      expect((await put(3, 8)).status).toBe(201);
      expect((await author(path, 'POST', await saveInput())).status).toBe(409);
      expect((await resolvePlayedDeck(id, owner))?.deckVersionId).toBe(first.id);
      const stale = await saveInput();
      await put(2, 2, 'new note');
      expect((await resolvePlayedDeck(id, owner))?.deckVersionId).toBe(first.id);
      expect((await author(path, 'POST', stale)).status).toBe(409);
      await put(1, 0);
      expect((await resolvePlayedDeck(id, owner))?.deckVersionId).toBe(open.id);
      expect((await author('/deck/' + id, 'PUT', { name: 'Second list' })).status).toBe(200);
      const diff = await versionDiff(id, open.id, owner);
      expect((await history()).entries[0].diff).toEqual(diff);
      expect(diff.metadata[0]?.before).toBe('First list');
      expect(diff.cards.map(c => c.after?.note)).toEqual([undefined, 'new note']);
      expect((await author(path, 'POST', await saveInput())).status).toBe(201);
      await put(1, 3);
      const bulk = await (
        await anon('/deck/bulk/data?ids=' + [first.id, open.id, id].join(','))
      ).json();
      expect(bulk.decks[first.id].deck.name).toBe('First list');
      expect(bulk.cards[first.id]).toHaveLength(2);
      expect(bulk.cards[open.id]).toHaveLength(1);
      expect(bulk.cards[id]).toHaveLength(3);
      expect(await versionDiff(id, open.id, owner)).toEqual(diff);
      expect((await deckHistory(id, undefined, 1, 1)).entries[0].diff).toEqual(diff);
      const deltas = await db
        .select()
        .from(deckVersionCard)
        .where(eq(deckVersionCard.versionId, open.id));
      expect(deltas.find(c => c.board === 1)?.quantity).toBe(0);
      expect(deltas.some(c => c.board === 3)).toBe(false);
      expect((await author('/deck/' + first.id, 'PUT', { name: 'Overwrite' })).status).toBe(404);
      const copy = await (await author('/deck/' + open.id + '/duplicate', 'POST')).json();
      expect((await (await author('/deck/' + copy.data.id + '/card')).json()).data).toHaveLength(1);
      expect(
        (await author('/deck/' + first.id + '/favorite', 'POST', { isFavorite: true })).status,
      ).toBe(201);
      expect((await (await author('/deck/' + id)).json()).isFavorite).toBeTruthy();
      await author('/deck/' + id, 'PUT', { public: 0 });
      for (const suffix of ['', '/card', '/json'])
        expect((await anon('/deck/' + first.id + suffix)).status).toBe(404);
      expect((await anon(path)).status).toBe(404);
      expect((await anon(path + '/' + first.id + '/diff')).status).toBe(404);
      expect(await resolvePlayedDeck(first.id, 'stranger')).toBeNull();
    } finally {
      await cleanup();
    }
  },
);

test.skipIf(!enabled)(
  'paged comparisons match single-version diffs across removals, re-additions and notes',
  async () => {
    const { id, author, anon, saveInput, put, cleanup } = await fixture();
    try {
      const path = '/deck/' + id + '/versions';
      const save = async () => {
        expect((await author(path, 'POST', await saveInput())).status).toBe(201);
      };
      await save();
      await put(1, 0);
      await save();
      await put(2, 2, 'new sideboard note');
      await save();
      await put(1, 3, 'back in main');
      await save();
      await author('/deck/' + id, 'PUT', { name: 'Updated name' });
      await save();
      await put(2, 0);
      for (const offset of [0, 3]) {
        const page = await anon(path + '?limit=3&offset=' + offset);
        const { data } = await page.json();
        expect(data.entries).toHaveLength(3);
        expect(data.hasMore).toBe(offset === 0);
        for (const entry of data.entries) {
          if (entry.number === 1) {
            expect(entry.diff).toBeNull();
          } else {
            const single = await anon(path + '/' + entry.id + '/diff');
            expect(single.status).toBe(200);
            expect(entry.diff).toEqual((await single.json()).data);
          }
        }
      }
    } finally {
      await cleanup();
    }
  },
);

test.skipIf(!enabled)(
  'saved notes are editable independently with access, version and conflict checks',
  async () => {
    const { id, author, member, anon, owner, history, saveInput, put, cleanup } = await fixture();
    try {
      const path = '/deck/' + id + '/versions';
      expect((await author(path, 'POST', await saveInput())).status).toBe(201);
      const [open, first] = (await history()).entries;
      const notePath = path + '/' + first.id + '/note';
      const update = { expectedChangeNote: first.changeNote, changeNote: 'Revised' };
      expect((await anon(notePath, 'PATCH', update)).status).toBe(401);
      expect((await member(notePath, 'PATCH', update)).status).toBe(404);
      expect((await deckHistory(id, undefined, 10, 0)).canEditNotes).toBe(false);
      expect((await author(path + '/' + open.id + '/note', 'PATCH', update)).status).toBe(404);
      expect((await author(notePath, 'PATCH', {})).status).toBe(400);
      for (const changeNote of ['x'.repeat(501), 'f.u.c.k.']) {
        expect((await author(notePath, 'PATCH', { ...update, changeNote })).status).toBe(400);
      }
      const copy = await (await author('/deck/' + id + '/duplicate', 'POST')).json();
      expect((await author(notePath.replace(id, copy.data.id), 'PATCH', update)).status).toBe(404);
      await put(1, 3);
      const before = await history();
      expect(before.canEditNotes).toBe(true);
      const snapshot = await resolvePlayedDeck(first.id, owner);
      const edits = await Promise.all(
        ['One', 'Two'].map(changeNote => author(notePath, 'PATCH', { ...update, changeNote })),
      );
      expect(edits.map(r => r.status).sort()).toEqual([200, 409]);
      const saved = (await history()).entries[1];
      expect(['One', 'Two']).toContain(saved.changeNote);
      expect(saved).toEqual({ ...first, changeNote: saved.changeNote });
      expect(
        (
          await author(notePath, 'PATCH', {
            expectedChangeNote: saved.changeNote,
            changeNote: '   ',
          })
        ).status,
      ).toBe(200);
      expect((await history()).entries[1].changeNote).toBeNull();
      expect(
        (
          await author(notePath, 'PATCH', {
            expectedChangeNote: null,
            changeNote: '  My changes  ',
          })
        ).status,
      ).toBe(200);
      expect(await history()).toEqual(before);
      expect(await resolvePlayedDeck(first.id, owner)).toEqual(snapshot);
    } finally {
      await cleanup();
    }
  },
);

test.skipIf(!enabled)(
  'team owners cannot grant themselves consent, and revocation immediately blocks saves',
  async () => {
    const { id, owner, editor, teamId, member, author, history, saveInput, cleanup } =
      await fixture();
    try {
      const path = '/deck/' + id;
      const write = () => member(path, 'PUT', { name: 'Updated list' });
      const teamDecksPath = '/teams/' + teamId + '/decks';
      const link = teamDecksPath + '/' + id;
      expect(
        (await member(teamDecksPath, 'POST', { deckId: id, ownerApproved: true })).status,
      ).toBe(201);
      expect(
        (await patchTeamMember(teamId, owner, editor, { allowTeamDeckEdits: true })).status,
      ).toBe(403);
      expect((await write()).status).toBe(404);
      expect(
        (await patchTeamMember(teamId, owner, owner, { allowTeamDeckEdits: true })).status,
      ).toBe(200);
      expect((await write()).status).toBe(404);
      expect((await (await member(path)).json()).teamEditor).toBe(false);
      expect((await member(link, 'PATCH', { ownerApproved: true })).status).toBe(404);
      expect((await author(link, 'PATCH', { ownerApproved: true })).status).toBe(200);
      expect((await (await member(path)).json()).teamEditor).toBe(true);
      expect((await write()).status).toBe(200);
      expect((await author(link, 'PATCH', { ownerApproved: false })).status).toBe(200);
      expect((await write()).status).toBe(404);
      expect((await author(link, 'DELETE')).status).toBe(200);
      expect((await author(teamDecksPath, 'POST', { deckId: id })).status).toBe(201);
      expect((await write()).status).toBe(200);
      expect((await member(path, 'PUT', { public: 0 })).status).toBe(403);
      expect((await member(path + '/versions', 'POST', await saveInput())).status).toBe(201);
      const [open, saved] = (await history()).entries;
      expect(saved.savedBy).toBe(editor);
      const notePath = path + '/versions/' + saved.id + '/note';
      expect((await deckHistory(id, editor, 10, 0)).canEditNotes).toBe(true);
      expect(
        (
          await member(notePath, 'PATCH', {
            expectedChangeNote: saved.changeNote,
            changeNote: 'Team build',
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await author(notePath, 'PATCH', {
            expectedChangeNote: 'Team build',
            changeNote: 'Team build 2',
          })
        ).status,
      ).toBe(200);
      expect((await history()).entries[1]).toEqual({ ...saved, changeNote: 'Team build 2' });
      expect((await author(link, 'DELETE')).status).toBe(200);
      const added = await author(teamDecksPath, 'POST', { deckId: saved.id });
      expect(added.status).toBe(201);
      expect((await added.json()).data).toMatchObject({ deckId: id, ownerApproved: true });
      expect((await author(teamDecksPath, 'POST', { deckId: open.id })).status).toBe(400);
      expect((await author(teamDecksPath, 'POST', { deckId: id })).status).toBe(400);
      await patchTeamMember(teamId, owner, editor, { allowTeamDeckEdits: false });
      expect((await deckHistory(id, editor, 10, 0)).canEditNotes).toBe(false);
      expect(
        (
          await member(notePath, 'PATCH', {
            expectedChangeNote: 'Team build 2',
            changeNote: 'Denied',
          })
        ).status,
      ).toBe(404);
      expect((await member(path + '/versions', 'POST', await saveInput())).status).toBe(404);
      await patchTeamMember(teamId, owner, owner, { allowTeamDeckEdits: true });
      await db.delete(teamMember).where(eq(teamMember.userId, owner));
      expect((await write()).status).toBe(404);
    } finally {
      await cleanup();
    }
  },
);

test.skipIf(!enabled)(
  'preview migration merges absolute changes from separate versions on the same board',
  async () => {
    const { id, owner, author, history, saveInput, put, cleanup } = await fixture();
    try {
      const preview = 'preview-' + id;
      await db.insert(deckCard).values({ deckId: id, cardId: preview, board: 1, quantity: 2 });
      await db.update(deck).set({ leaderCardId1: preview }).where(eq(deck.id, id));
      for (const n of [1, 3, 0]) {
        await put(1, n);
        expect((await author('/deck/' + id + '/versions', 'POST', await saveInput())).status).toBe(
          201,
        );
      }
      await db.transaction(tx => migrateVersionCard(tx, preview, 'test-1'));
      const rows = (await history()).entries.slice(1);
      for (const [i, row] of rows.entries()) {
        const resolved = await resolvePlayedDeck(row.id, owner);
        expect(resolved?.deck.leaderCardId1).toBe('test-1');
        expect(resolved?.decklist[0].quantity).toBe([2, 5, 3][i]);
      }
    } finally {
      await cleanup();
    }
  },
);

test.skipIf(!enabled)(
  'Karabast import and retry keep version links, team statistics and lobby matches on the parent',
  async () => {
    const { id, owner, author, anon, teamId, history, saveInput, put, cleanup } = await fixture();
    const credentials = {
      integration: 'karabast',
      client_id: process.env.KARABAST_CLIENT_ID,
      client_secret: process.env.KARABAST_CLIENT_SECRET,
      external_user_id: crypto.randomUUID(),
    };
    try {
      const link = await author('/integration/link-create', 'POST', {
        clientId: credentials.client_id,
        externalUserId: credentials.external_user_id,
        scopes: [],
        integration: 'karabast',
      });
      expect(link.status).toBe(200);
      const confirm = await anon('/integration/link-confirm', 'POST', {
        ...credentials,
        link_token: (await link.json()).linkToken,
      });
      expect(confirm.status).toBe(200);
      const refresh = await anon('/integration/refresh-token', 'POST', {
        ...credentials,
        refresh_token: (await confirm.json()).refresh_token,
      });
      expect(refresh.status).toBe(200);
      const tokens = await refresh.json();
      const lobbyId = crypto.randomUUID();
      const send = async (deckId: string, gameId: string, secret = credentials.client_secret) => {
        const data = {
          gameId,
          lobbyId,
          startedAt: '',
          finishedAt: '',
          format: 'premier',
          roundNumber: 1,
          sequenceNumber: 1,
          players: [
            {
              data: {
                id: credentials.external_user_id,
                accessToken: tokens.access_token,
                deck: { id: deckId },
                isWinner: true,
              },
            },
          ],
        };
        return anon('/integration/karabast/game-result', 'POST', {
          ...credentials,
          client_secret: secret,
          data,
        });
      };
      const game = crypto.randomUUID();
      expect((await send(id, game, 'invalid')).status).toBe(400);
      expect((await send(id, game)).status).toBe(200);
      const [open, first] = (await history()).entries;
      expect(first.automatic).toBe(true);
      await put(1, 3);
      const working = crypto.randomUUID(),
        pinned = crypto.randomUUID();
      expect((await send(id, working)).status).toBe(200);
      expect((await author('/deck/' + id + '/versions', 'POST', await saveInput())).status).toBe(
        201,
      );
      expect((await send(first.id.replaceAll('-', ''), pinned)).status).toBe(200);
      expect((await send(id, game)).status).toBe(200);
      const exported = async (ref: string) =>
        (await (await anon('/deck/' + ref + '/json')).json()).deck[0].count;
      expect(await exported(first.id.replaceAll('-', ''))).toBe(1);
      expect(await exported(id)).toBe(3);
      expect(await exported(open.id)).toBe(3);
      const results = await db.select().from(gameResult).where(eq(gameResult.userId, owner));
      expect(results).toHaveLength(3);
      for (const result of results) {
        expect(result.deckId).toBe(id);
        expect(result.deckVersionId).toBe(result.gameId === working ? open.id : first.id);
      }
      for (const suffix of ['', '?teamId=' + teamId]) {
        const games = await (await author('/results' + suffix)).json();
        expect(games).toHaveLength(3);
        for (const row of games) {
          expect(row.deckId).toBe(id);
          expect(row.deckVersionId).toBe(row.gameId === working ? open.id : first.id);
        }
      }
      const teamView = await (await author('/teams/' + teamId + '/decks')).json();
      expect(teamView.data).toHaveLength(1);
      expect(teamView.data[0]).toMatchObject({ deck: { id }, ownerApproved: false });
      const mappings = await db
        .select()
        .from(karabastLobbyMatch)
        .where(eq(karabastLobbyMatch.userId, owner));
      expect(mappings).toHaveLength(2);
      expect(mappings.every(row => row.deckId === id && !!row.deckVersionId)).toBe(true);
      const raw = await db
        .select()
        .from(integrationGameData)
        .where(eq(integrationGameData.userId1, owner));
      expect(JSON.stringify(raw).includes('accessToken')).toBe(false);
      await db
        .update(userIntegration)
        .set({ refreshTokenExpiresAt: new Date(0) })
        .where(eq(userIntegration.userId, owner));
      expect(
        (
          await anon('/integration/refresh-token', 'POST', {
            ...credentials,
            refresh_token: tokens.refresh_token,
          })
        ).status,
      ).toBe(400);
      expect((await anon('/integration/unlink', 'POST', credentials)).status).toBe(200);
      expect((await deleteDecksOwnedByUser(owner, [id])).status).toBe('deleted');
      expect(await db.select().from(deckVersion).where(eq(deckVersion.deckId, id))).toHaveLength(0);
      const [deleted] = await db
        .select()
        .from(gameResult)
        .where(and(eq(gameResult.userId, owner), eq(gameResult.gameId, game)));
      expect(deleted.deckId).toBeNull();
      expect(deleted.deckVersionId).toBeNull();
    } finally {
      await cleanup();
    }
  },
);

test.skipIf(!enabled)(
  'a public deck played by another user tracks the current version without granting edit access',
  async () => {
    const { id, editor, member, history, author, put, saveInput, cleanup } = await fixture();
    const path = '/deck/' + id;
    try {
      const initial = await resolvePlayedDeck(id, editor);
      const [open, saved] = (await history()).entries;
      expect(initial?.deckVersionId).toBe(saved.id);
      expect(saved.automatic).toBe(true);
      expect(saved.savedBy).toBeNull();
      expect((await member(path + '/versions', 'POST', await saveInput())).status).toBe(404);
      await put(1, 2);
      const working = await resolvePlayedDeck(id, editor);
      expect(working?.deckVersionId).toBe(open.id);
      expect(working?.decklist[0].quantity).toBe(2);
      await put(1, 3);
      expect((await resolvePlayedDeck(open.id, editor))?.decklist[0].quantity).toBe(3);
      expect((await author(path + '/versions', 'POST', await saveInput())).status).toBe(201);
      await put(1, 1);
      expect((await resolvePlayedDeck(open.id, editor))?.decklist[0].quantity).toBe(3);
      expect((await resolvePlayedDeck(saved.id, editor))?.decklist[0].quantity).toBe(1);
    } finally {
      await cleanup();
    }
  },
);

test.skipIf(!enabled)(
  'legacy lobby keys upgrade once and both linked players move together on a version switch',
  async () => {
    const { id, owner, editor, author, history, saveInput, put, cleanup } = await fixture();
    try {
      const lobbyId = crypto.randomUUID();
      const matchId = crypto.randomUUID();
      const original = {
        userId: owner,
        deckId: id,
        lobbyId,
        opponentLeaderCardId: null,
        opponentBaseCardKey: null,
      };
      await db
        .insert(karabastLobbyMatch)
        .values({ ...original, matchId, lookupKey: buildKarabastLobbyMatchLookupKey(original) });
      await author('/deck/' + id + '/versions', 'POST', await saveInput());
      const [open, first] = (await history()).entries;
      const play = (ref: string) =>
        playGame({
          id: crypto.randomUUID(),
          gameId: crypto.randomUUID(),
          userId1: owner,
          userId2: editor,
          integrationId: 1,
          lobbyId,
          createdAt: new Date().toISOString(),
          data: {
            players: [{ data: { deck: { id: ref } } }, { data: { deck: { id: first.id } } }],
          },
        });
      const firstGame = await play(id);
      expect(firstGame).toEqual({ 0: matchId, 1: matchId });
      expect(await play(first.id)).toEqual(firstGame);
      await put(1, 3);
      const second = await play(id);
      expect(second[0]).toBe(second[1]);
      expect(second[0]).not.toBe(matchId);
      expect(await play(open.id)).toEqual(second);
      const mappings = await db
        .select()
        .from(karabastLobbyMatch)
        .where(eq(karabastLobbyMatch.lobbyId, lobbyId));
      expect(mappings).toHaveLength(4);
      for (const row of mappings) {
        expect(row.deckId).toBe(id);
        expect(row.deckVersionId).toBe(
          row.matchId === second[0] && row.userId === owner ? open.id : first.id,
        );
      }
      expect(await resolvePlayedDeck(crypto.randomUUID(), owner)).toBeNull();
    } finally {
      await cleanup();
    }
  },
);

test.skipIf(!enabled)(
  'metadata-only saves preserve omitted fields, reject stale writes and paginate across predecessors',
  async () => {
    const { id, owner, author, history, saveInput, cleanup } = await fixture();
    const path = '/deck/' + id;
    try {
      expect((await author(path, 'PUT', { description: 'Testing v1' })).status).toBe(200);
      expect((await author(path + '/versions', 'POST', await saveInput())).status).toBe(201);
      const [open, first] = (await history()).entries;
      const stale = (await history()).updatedAt;
      await author(path, 'PUT', { name: 'Another title' });
      expect(
        (await author(path, 'PUT', { name: 'Overwritten', expectedUpdatedAt: stale })).status,
      ).toBe(409);
      expect(
        (
          await author(path + '/card', 'POST', {
            cardId: 'stale',
            board: 1,
            quantity: 1,
            expectedUpdatedAt: stale,
          })
        ).status,
      ).toBe(409);
      expect((await resolvePlayedDeck(id, owner))?.deckVersionId).toBe(first.id);
      expect((await author(path + '/versions', 'POST', await saveInput())).status).toBe(201);
      const middle = await deckHistory(id, owner, 1, 1);
      expect(middle.hasMore).toBe(true);
      expect(middle.entries[0]).toMatchObject({ id: open.id, cardChanges: 0, metadataChanges: 1 });
      expect((await resolvePlayedDeck(open.id, owner))?.deck.description).toBe('Testing v1');
      expect((await author(path + '/versions/' + crypto.randomUUID() + '/diff')).status).toBe(404);
    } finally {
      await cleanup();
    }
  },
);

test.skipIf(!enabled)(
  'limited decks retain their own storage and parent-only Karabast statistics',
  async () => {
    const { id, owner, author, put, saveInput, cleanup } = await fixture();
    const pool = crypto.randomUUID();
    try {
      const input = await saveInput();
      await db.insert(cardPools).values({ id: pool, userId: owner, type: 'sealed' });
      await db.update(deck).set({ cardPoolId: pool }).where(eq(deck.id, id));
      const path = '/deck/' + id;
      expect((await author(path + '/versions')).status).toBe(404);
      expect((await author(path + '/versions', 'POST', input)).status).toBe(409);
      expect((await put(1, 2)).status).toBe(409);
      // Constructed rows in the fixture must not leak into a card-pool deck.
      expect((await (await author(path + '/card')).json()).data).toEqual([]);
      expect((await (await author('/deck/bulk/data?ids=' + id)).json()).cards[id]).toEqual([]);
      expect(await resolvePlayedDeck(id, owner)).toMatchObject({ deckId: id, deckVersionId: null });
      expect(await db.select().from(deckVersion).where(eq(deckVersion.deckId, id))).toHaveLength(0);
    } finally {
      await db.update(deck).set({ cardPoolId: null }).where(eq(deck.id, id));
      await db.delete(cardPools).where(eq(cardPools.id, pool));
      await cleanup();
    }
  },
);

test.skipIf(!enabled)(
  'a slow import refresh cannot overwrite newer edits or rewrite saved lists',
  async () => {
    const { id, owner, author, history, saveInput, put, cleanup } = await fixture();
    try {
      expect((await author('/deck/' + id + '/versions', 'POST', await saveInput())).status).toBe(
        201,
      );
      const { updatedAt, entries } = await history();
      const refresh = (expectedUpdatedAt: string) =>
        refreshImportedDeckForUser({
          deckId: id,
          userId: owner,
          expectedUpdatedAt,
          parsedDeck: {
            name: 'External list',
            leaderCardId1: undefined,
            leaderCardId2: undefined,
            baseCardId: undefined,
            errors: [],
            cards: [{ cardId: 'refreshed', board: 1, quantity: 3, note: '' }],
          },
        });
      await put(1, 2);
      await expect(refresh(updatedAt)).rejects.toMatchObject({ status: 409 });
      expect((await resolvePlayedDeck(id, owner))?.decklist[0].quantity).toBe(2);
      await refresh((await history()).updatedAt);
      expect((await resolvePlayedDeck(id, owner))?.decklist[0].cardId).toBe('refreshed');
      expect((await resolvePlayedDeck(entries[1].id, owner))?.decklist[0].quantity).toBe(1);
    } finally {
      await cleanup();
    }
  },
);

async function retryFixture(f: Awaited<ReturnType<typeof fixture>>) {
  const { author, member, anon, id } = f;
  const credentials = {
    integration: 'karabast',
    client_id: process.env.KARABAST_CLIENT_ID,
    client_secret: process.env.KARABAST_CLIENT_SECRET,
  };
  const connect = async (viewer: typeof author) => {
    const external_user_id = crypto.randomUUID();
    const link = await viewer('/integration/link-create', 'POST', {
      clientId: credentials.client_id,
      externalUserId: external_user_id,
      scopes: [],
      integration: credentials.integration,
    });
    const confirm = await anon('/integration/link-confirm', 'POST', {
      ...credentials,
      external_user_id,
      link_token: (await link.json()).linkToken,
    });
    expect(confirm.status).toBe(200);
    return { id: external_user_id, accessToken: (await confirm.json()).access_token };
  };
  const player = await connect(member);
  const opponent = await connect(author);
  const lobbyId = crypto.randomUUID();
  const send = async (ref: string, gameId: string, linked = true) => {
    const result = await anon('/integration/karabast/game-result', 'POST', {
      ...credentials,
      data: {
        gameId,
        lobbyId,
        startedAt: '',
        finishedAt: '',
        format: 'premier',
        roundNumber: 1,
        sequenceNumber: 1,
        players: [
          { data: { ...player, deck: { id: ref }, isWinner: true } },
          {
            data: {
              ...opponent,
              accessToken: linked ? opponent.accessToken : null,
              deck: { id },
              isWinner: false,
            },
          },
        ],
      },
    });
    expect(result.status).toBe(200);
  };

  return { send, lobbyId };
}

test.skipIf(!enabled)(
  'Karabast retries retain deck, version and match when access or player linkage changes',
  async () => {
    const f = await fixture();
    const { id, owner, editor, author, member, teamId, history, cleanup } = f;
    try {
      const { send, lobbyId } = await retryFixture(f);
      const game = crypto.randomUUID(),
        pinned = crypto.randomUUID();
      await send(id, game);
      const [, first] = (await history()).entries;
      await send(first.id, pinned);
      const read = async () =>
        (await (await member('/results?teamId=' + teamId)).json())
          .filter((r: { userId: string }) => r.userId === editor)
          .map(
            ({
              gameId,
              deckId,
              deckVersionId,
              matchId,
              otherData,
            }: typeof gameResult.$inferSelect) => ({
              gameId,
              deckId,
              deckVersionId,
              matchId,
              otherData,
            }),
          );
      const original = await read();
      expect(original).toHaveLength(2);
      expect(original[0].matchId).toBe(original[1].matchId);
      await send(id, game, false);
      expect(await read()).toEqual(original);
      expect(
        (await author('/deck/' + id, 'PUT', { public: 0, name: 'Private revision' })).status,
      ).toBe(200);
      await send(id, game, false);
      await send(first.id, pinned);
      expect(await read()).toEqual(original);
      expect((await member('/deck/' + first.id)).status).toBe(404);
      expect(
        await db.select().from(karabastLobbyMatch).where(eq(karabastLobbyMatch.lobbyId, lobbyId)),
      ).toHaveLength(2);
      // New games still have to pass the access check.
      await send(first.id, crypto.randomUUID(), false);
      expect(await read()).toEqual(original);
      const games = await db.select().from(gameResult).where(eq(gameResult.userId, editor));
      expect(games).toHaveLength(3);
      expect(games.filter(row => row.deckId === null && row.deckVersionId === null)).toHaveLength(
        1,
      );
      expect(await resolvePlayedDeck(first.id, editor)).toBeNull();
      expect(await resolvePlayedDeck(first.id, owner)).toBeTruthy();
      expect((await author('/teams/' + teamId + '/decks/' + id, 'DELETE')).status).toBe(200);
      await send(first.id, pinned);
      expect(await read()).toHaveLength(0);
    } finally {
      await cleanup();
    }
  },
);

test.skipIf(!enabled)(
  'a pinned opponent keeps the same lobby mapping across partial retries',
  async () => {
    const { id, owner, editor, cleanup } = await fixture();
    try {
      const first = await resolvePlayedDeck(id, owner);
      const payload = {
        id: crypto.randomUUID(),
        lobbyId: crypto.randomUUID(),
        gameId: crypto.randomUUID(),
        userId1: owner,
        userId2: editor,
        integrationId: 1,
        createdAt: new Date().toISOString(),
        data: {
          players: [
            { data: { deck: { id: first?.deckVersionId } } },
            { data: { deck: { id: first?.deckVersionId } } },
          ],
        },
      };
      const both = await playGame(payload);
      const one = await playGame({ ...payload, userId2: null });
      expect(one).toEqual({ 0: both[0] });
      expect(await playGame(payload)).toEqual(both);
    } finally {
      await cleanup();
    }
  },
);

test.skipIf(!enabled)(
  'a player using an external deck keeps the game match when the opponent token disappears',
  async () => {
    const f = await fixture();
    try {
      const { send, lobbyId } = await retryFixture(f);
      const game = crypto.randomUUID();
      await send('external-list', game);
      const getGame = async () =>
        (await db.select().from(gameResult).where(eq(gameResult.userId, f.editor)))[0]!;
      const original = await getGame();
      expect(original.deckId).toBeNull();
      await send('external-list', game, false);
      expect((await getGame()).matchId).toBe(original.matchId);
      expect(
        await db.select().from(karabastLobbyMatch).where(eq(karabastLobbyMatch.lobbyId, lobbyId)),
      ).toHaveLength(2);
    } finally {
      await f.cleanup();
    }
  },
);

test.skipIf(!enabled)(
  'a late-linked player can join a retry even when another match already uses the full lookup key',
  async () => {
    const f = await fixture();
    try {
      const { send, lobbyId } = await retryFixture(f);
      const game = crypto.randomUUID(),
        next = crypto.randomUUID();
      const matches = async (id: string) =>
        (await db.select().from(gameResult).where(eq(gameResult.gameId, id))).map(g => g.matchId);
      await send(f.id, game, false);
      const [first] = await matches(game);
      await send(f.id, next);
      const [second] = await matches(next);
      expect(second).not.toBe(first);
      await send(f.id, game);
      await send(f.id, game);
      expect(await matches(game)).toEqual([first, first]);
      expect(await matches(next)).toEqual([second, second]);
      const links = await db
        .select()
        .from(karabastLobbyMatch)
        .where(eq(karabastLobbyMatch.lobbyId, lobbyId));
      expect(links.filter(row => row.matchId === first)).toHaveLength(2);
      expect(
        links.filter(row => row.lookupKey.startsWith('["karabast-lobby-match/retry",')),
      ).toMatchObject([{ matchId: first, userId: f.owner }]);
    } finally {
      await f.cleanup();
    }
  },
);

test.skipIf(!enabled)(
  'overlapping deliveries with an external deck and a missing token commit one match',
  async () => {
    const f = await fixture();
    try {
      const { send, lobbyId } = await retryFixture(f);
      const game = crypto.randomUUID();
      // Queue both webhook calls at the lobby lock before either can write a match.
      const deliveries: Promise<void>[] = [];
      let waiting = 0;
      let deliveryError: unknown;
      await db.transaction(async tx => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(${KARABAST_LOBBY_MATCH_LOCK_NAMESPACE}, hashtext(${lobbyId}))`,
        );
        const deadline = performance.now() + 10_000;
        for (const linked of [true, false]) {
          deliveries.push(
            send('external-list', game, linked).catch(error => {
              deliveryError = error;
            }),
          );
          while (!deliveryError && performance.now() < deadline) {
            const [locks] = await tx.execute(sql`
              SELECT count(*)::int AS waiting FROM pg_locks
              WHERE locktype = 'advisory' AND classid = ${KARABAST_LOBBY_MATCH_LOCK_NAMESPACE}
                AND objid = hashtext(${lobbyId})::oid AND NOT granted
            `);
            waiting = Number(locks.waiting);
            if (waiting === deliveries.length) break;
            await Bun.sleep(10);
          }
          if (deliveryError || waiting !== deliveries.length) break;
        }
      });
      await Promise.all(deliveries);
      if (deliveryError) throw deliveryError;
      expect(waiting).toBe(2);
      const games = await db.select().from(gameResult).where(eq(gameResult.gameId, game));
      const links = await db
        .select()
        .from(karabastLobbyMatch)
        .where(eq(karabastLobbyMatch.lobbyId, lobbyId));
      expect(games).toHaveLength(2);
      expect(links).toHaveLength(2);
      expect(new Set([...games, ...links].map(row => row.matchId)).size).toBe(1);
    } finally {
      await f.cleanup();
    }
  },
  20_000,
);
