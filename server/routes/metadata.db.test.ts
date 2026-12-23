// METADATA_DB_TEST=1 bun --env-file=.env.worktree test server/routes/metadata.db.test.ts
import { expect, test } from 'bun:test';
import { eq, inArray } from 'drizzle-orm';
import { parseHTML } from 'linkedom';
import { creationDocumentSchema, creatorProfileSchema } from '../../shared/creators/contracts.ts';
import { emptyPostDocument } from '../../shared/posts/content.ts';
import app from '../app.ts';
import { db } from '../db';
import { artist, artistAlias } from '../db/schema/artist.ts';
import { user } from '../db/schema/auth-schema.ts';
import { cardGroup } from '../db/schema/card_group.ts';
import { cardPools } from '../db/schema/card_pool.ts';
import { cardPoolDecks } from '../db/schema/card_pool_deck.ts';
import { collection } from '../db/schema/collection.ts';
import { creation, creatorProfile } from '../db/schema/creator_hub.ts';
import { deck } from '../db/schema/deck.ts';
import { team } from '../db/schema/team.ts';
import { tournament } from '../db/schema/tournament.ts';
import { tournamentDeck } from '../db/schema/tournament_deck.ts';
import { tournamentGroup } from '../db/schema/tournament_group.ts';
import { userFile } from '../db/schema/user_file.ts';
import { userAlbum, userAlbumItem } from '../db/schema/user_album.ts';
import { meta } from '../db/schema/meta.ts';

const databaseTest = test.skipIf(process.env.METADATA_DB_TEST !== '1');
function fixtureId() {
  const target = new URL(process.env.DATABASE_URL!);
  if (target.hostname !== '127.0.0.1' || !target.pathname.startsWith('/swubase_'))
    throw Error('Use an isolated worktree database.');
  return crypto.randomUUID();
}

async function initialHtml(path: string) {
  const response = await app.request(path, { headers: { 'User-Agent': 'Discordbot/2.0' } });
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).not.toContain('PRIVATE');
  return parseHTML(html).document;
}

async function preview(path: string, canonical = path) {
  const { head, title } = await initialHtml(path);
  const content = (name: string) =>
    head.querySelector(`meta[property="${name}"]`)?.getAttribute('content');
  expect(head.querySelector('meta[name=robots]')?.getAttribute('content')).toBe('index, follow');
  expect(content('og:url')).toBe('https://swubase.com' + canonical);
  expect(head.querySelector('link[rel=canonical]')?.getAttribute('href')).toBe(content('og:url'));
  expect(content('og:title')).toBe(title);
  expect(content('og:image')).toStartWith('https://');
  expect(head.querySelector('meta[name="twitter:image"]')?.getAttribute('content')).toBe(
    content('og:image'),
  );
  return {
    title,
    description: content('og:description'),
    image: content('og:image'),
    type: content('og:type'),
  };
}

async function excluded(...paths: string[]) {
  for (const path of paths) {
    const { head, title } = await initialHtml(path);
    expect(title).toBe('SWUBase');
    expect(head.querySelector('meta[name=robots]')?.getAttribute('content')).toBe(
      'noindex, nofollow',
    );
    expect(
      head.querySelector('link[rel=canonical],meta[property^="og:"],meta[name^="twitter:"]'),
    ).toBeNull();
  }
}

databaseTest(
  'creator tabs and published article use public attribution and cover, never drafts or expired sources',
  async () => {
    const id = fixtureId(),
      slug = 'preview-' + id;
    const profile = creatorProfileSchema.parse({
      slug,
      name: 'Cards & Co',
      tagline: 'A deck a day',
      bio: emptyPostDocument(),
      languages: ['en'],
      specialties: [],
      links: [],
      avatarUrl: 'https://example.org/avatar.png',
      bannerUrl: 'https://example.org/banner.png?token=PRIVATE',
    });
    const published = creationDocumentSchema.parse({
      title: 'The "best" <deck>',
      medium: 'article',
      summary: 'Test $& strategy',
      coverUrl: 'https://example.org/card.webp',
      body: emptyPostDocument(),
      tags: [],
      references: [],
      chapters: [],
    });
    const draft = {
      ...published,
      title: 'PRIVATE',
      summary: 'PRIVATE',
      coverUrl: 'https://example.org/PRIVATE',
    };
    try {
      await db.insert(creatorProfile).values({ id, slug, profile });
      await db.insert(creation).values({ id, creatorId: id, draft });
      const creator = '/creators/' + slug;
      const article = '/content/' + id;
      expect(await preview(creator)).toMatchObject({
        description: profile.tagline,
        image: profile.avatarUrl,
        type: 'profile',
      });
      expect(
        (await preview(creator + '/articles/?returnTo=PRIVATE', creator + '/articles')).title,
      ).toContain('Articles');
      await excluded(creator + '/claim', article);
      await db
        .update(creation)
        .set({ published, publishedAt: new Date().toISOString() })
        .where(eq(creation.id, id));
      expect(await preview(article)).toEqual({
        title: published.title + ' | Cards & Co | SWUBase',
        description: published.summary,
        image: published.coverUrl,
        type: 'article',
      });
      await db
        .update(creation)
        .set({ sourceVideoId: id, sourceStatus: 'expired', published: draft })
        .where(eq(creation.id, id));
      await excluded(article);
    } finally {
      await db.delete(creatorProfile).where(eq(creatorProfile.id, id));
    }
  },
);

databaseTest('only public team profiles and published card groups are discoverable', async () => {
  const id = fixtureId(),
    shortcut = 'team-' + id.slice(0, 12);
  const group = '/cards/groups/' + id;
  try {
    await db.insert(team).values({ id, shortcut, name: 'PRIVATE', privacy: 'private' });
    await db.insert(cardGroup).values({
      id,
      title: 'PRIVATE',
      variantIds: ['332nd-stalwart---240-twilight-of-the-republic'],
    });
    await excluded('/teams/' + id, '/teams/' + shortcut, group, '/cards/promos?promoGroup=' + id);
    await db
      .update(team)
      .set({ name: 'Test Team', privacy: 'public', logoUrl: 'https://images.swubase.com/logo.png' })
      .where(eq(team.id, id));
    await db
      .update(cardGroup)
      .set({ title: 'Tournament Promos', published: true })
      .where(eq(cardGroup.id, id));
    expect(await preview('/teams/' + id, '/teams/' + shortcut)).toMatchObject({
      title: 'Test Team | Team | SWUBase',
      image: 'https://images.swubase.com/logo.png',
    });
    expect((await preview('/teams/' + shortcut)).title).toContain('Test Team');
    await excluded('/teams/' + shortcut + '/events', '/teams/' + shortcut + '?teamTab=members');
    expect((await preview(group)).image).toContain('332nd-stalwart');
  } finally {
    await db.delete(team).where(eq(team.id, id));
    await db.delete(cardGroup).where(eq(cardGroup.id, id));
  }
});

databaseTest(
  'artists resolve catalog-only credits, dotted aliases and canonical encoded names',
  async () => {
    const id = fixtureId(),
      key = 'a.b. ' + id,
      alias = 'test-' + id;
    const path = '/artists/' + encodeURIComponent(key);
    try {
      expect((await preview('/artists/Ario%20Murti', '/artists/ario%20murti')).image).toContain(
        '/cards/',
      );
      const artwork = '332nd-stalwart%3A332nd-stalwart---240-twilight-of-the-republic';
      expect((await preview('/artists/ario%20murti?artistArtwork=' + artwork)).title).toContain(
        '332nd Stalwart',
      );
      await db.insert(artist).values([
        { key, name: 'A.B. Smith' },
        { key: alias, name: 'Alias' },
      ]);
      await db.insert(artistAlias).values({ key: alias, canonicalKey: key });
      expect((await preview(path)).title).toContain('A.B. Smith');
      expect(await preview('/artists/' + alias, path)).toEqual(await preview(path));
    } finally {
      await db.delete(artist).where(inArray(artist.key, [key, alias]));
    }
  },
);

databaseTest(
  'public display names, calendar permissions, albums and collections follow visibility changes',
  async () => {
    const id = fixtureId(),
      userId = 'user-' + id;
    const profile = '/users/' + userId,
      album = '/albums/' + id,
      list = '/collections/' + id;
    try {
      await insertUser(userId);
      await db.insert(userAlbum).values({ id, userId, title: 'PRIVATE', visibility: 'unlisted' });
      await db.insert(collection).values({ id, userId, title: 'PRIVATE', collectionType: 2 });
      expect((await preview(profile)).title).toContain(userId);
      await excluded(
        profile + '/calendar',
        profile + '?userTab=calendar',
        album,
        '/galleries/' + id,
        list,
      );
      await db.update(user).set({ calendarPrivacy: 'public' }).where(eq(user.id, userId));
      await db
        .update(userAlbum)
        .set({ visibility: 'public', title: 'Event photos' })
        .where(eq(userAlbum.id, id));
      await db
        .update(collection)
        .set({ public: true, title: 'Trade targets' })
        .where(eq(collection.id, id));
      expect((await preview(profile + '/calendar', profile + '?userTab=calendar')).title).toContain(
        'Calendar',
      );
      expect((await preview('/galleries/' + id, album)).title).toContain('Event photos');
      expect(await preview(list)).toMatchObject({
        title: 'Trade targets | Wantlist | SWUBase',
        description: 'Star Wars: Unlimited wantlist by ' + userId + '.',
      });
    } finally {
      await db.delete(collection).where(eq(collection.id, id));
      await db.delete(user).where(eq(user.id, userId));
    }
  },
);

function insertUser(id: string) {
  return db.insert(user).values({
    id,
    name: 'PRIVATE',
    displayName: id,
    email: 'PRIVATE' + id + '@invalid.local',
    emailVerified: false,
    currency: 'USD',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

databaseTest(
  'tournament subpages, deck links and meta groups expose only public selections',
  async () => {
    const id = fixtureId(),
      userId = 'user-' + id;
    const event = '/tournaments/' + id,
      deckPath = '/decks/' + id;
    const [season] = await db.select().from(meta).where(eq(meta.format, 1)).limit(1);
    const analysis = '/meta?metaId=' + season.id + '&page=decks';
    const selected = '?maDeckId=' + id;
    const grouped = analysis + '&maTournamentGroupId=' + id;
    const week = '/tournaments/planetary-qualifiers?metaId=' + season.id + '&weekId=' + id;
    try {
      await insertUser(userId);
      await db.insert(tournament).values({
        id,
        userId,
        name: 'Prague Open',
        type: 'pq',
        location: 'Prague',
        continent: 'Europe',
        attendance: 64,
        days: 1,
        date: new Date('2026-03-08'),
        format: 1,
        imported: true,
        meta: season.id,
      });
      await db.insert(deck).values({
        id,
        userId,
        format: 1,
        public: 0,
        name: 'PRIVATE',
        leaderCardId1: 'admiral-trench--chk-chk-chk-chk',
        baseCardId: 'data-vault',
      });
      await db.insert(tournamentDeck).values({
        deckId: id,
        tournamentId: id,
        topRelativeToPlayerCount: true,
        recordWin: 1,
        recordLose: 0,
        recordDraw: 0,
        points: 3,
      });
      await db
        .insert(tournamentGroup)
        .values({ id, metaId: season.id, name: 'PRIVATE', visible: false });
      expect(await preview(event, event + '/details')).toEqual(await preview(event + '/details'));
      const titles = new Set<string>();
      for (const tab of [
        'details',
        'decks',
        'matchups',
        'meta',
        'photos',
        'community-content',
        'card-stats',
      ]) {
        const path = event + '/' + tab;
        const result = await preview(path + '?eventAlbum=PRIVATE', path);
        expect(result.description).toContain('Prague Open');
        titles.add(result.title);
      }
      expect(titles.size).toBe(7);
      await excluded(deckPath, grouped, week, event + '/unknown', event + '/decks' + selected);
      await db.update(deck).set({ public: 2 }).where(eq(deck.id, id));
      await excluded(deckPath, analysis + '&maDeckId=' + id, event + '/decks' + selected);
      await db.update(deck).set({ name: 'Trench', public: 1 }).where(eq(deck.id, id));
      const deckPreview = await preview(deckPath);
      expect(deckPreview.image).toContain('/decks/admiral-trench');
      expect((await preview(deckPath + '?deckTab=article')).title).toContain('Guide & Discussion');
      await excluded(
        deckPath + '?deckTab=article&deckArticleEdit=true',
        deckPath + '?deckTab=collection',
      );
      const photos = event + '/photos?eventAlbum=' + id;
      await db.insert(userAlbum).values({ id, userId, title: 'Highlights', visibility: 'public' });
      await db.insert(userFile).values({
        id,
        userId,
        fileName: 'PRIVATE',
        imageKey: 'PRIVATE',
        thumbnailKey: 'preview/cover.webp',
        originalByteSize: 64,
        byteSize: 64,
        thumbnailByteSize: 32,
        width: 10,
        height: 10,
      });
      await db.insert(userAlbumItem).values({ albumId: id, fileId: id, position: 0 });
      await excluded(photos);
      await db.update(userAlbum).set({ tournamentId: id }).where(eq(userAlbum.id, id));
      expect((await preview(photos, '/albums/' + id)).image).toBe(
        'https://images.swubase.com/preview/cover.webp',
      );
      expect(await preview(event + '/decks' + selected, deckPath)).toEqual(deckPreview);
      expect(await preview(analysis + '&maDeckId=' + id, deckPath)).toEqual(deckPreview);
      await db.update(tournamentGroup).set({ name: 'PQ Week 2' }).where(eq(tournamentGroup.id, id));
      expect((await preview(week)).title).toContain('Week 2');
      await db
        .update(tournamentGroup)
        .set({ name: 'Regional events', visible: true })
        .where(eq(tournamentGroup.id, id));
      expect((await preview(grouped)).title).toContain('Regional events');
    } finally {
      await db.delete(tournamentGroup).where(eq(tournamentGroup.id, id));
      await db.delete(tournamentDeck).where(eq(tournamentDeck.tournamentId, id));
      await db.delete(deck).where(eq(deck.id, id));
      await db.delete(tournament).where(eq(tournament.id, id));
      await db.delete(user).where(eq(user.id, userId));
    }
  },
);

databaseTest(
  'limited decks require a public pool and public deck visibility in both tables',
  async () => {
    const id = fixtureId(),
      userId = 'user-' + id;
    const pool = '/limited/pool/' + id + '/detail',
      path = '/limited/deck/' + id;
    try {
      await insertUser(userId);
      await db
        .insert(cardPools)
        .values({ id, userId, name: 'Daily challenge', visibility: 'unlisted', status: 'ready' });
      await db
        .insert(deck)
        .values({ id, userId, format: 3, name: 'Sealed deck', public: 1, cardPoolId: id });
      await db
        .insert(cardPoolDecks)
        .values({ deckId: id, cardPoolId: id, userId, visibility: 'public' });
      await excluded(pool, path, '/decks/' + id);
      await db
        .update(cardPools)
        .set({ visibility: 'public', status: 'in_progress' })
        .where(eq(cardPools.id, id));
      await excluded(pool, path, '/decks/' + id);
      await db.update(cardPools).set({ status: 'ready' }).where(eq(cardPools.id, id));
      expect((await preview(pool)).title).toContain('Daily challenge');
      expect((await preview(path)).title).toContain('Sealed deck');
      await db
        .update(cardPoolDecks)
        .set({ visibility: 'private' })
        .where(eq(cardPoolDecks.deckId, id));
      await excluded(path);
    } finally {
      await db.delete(cardPoolDecks).where(eq(cardPoolDecks.deckId, id));
      await db.delete(deck).where(eq(deck.id, id));
      await db.delete(cardPools).where(eq(cardPools.id, id));
      await db.delete(user).where(eq(user.id, userId));
    }
  },
);

databaseTest('missing records never masquerade as the homepage', async () => {
  const id = fixtureId();
  await excluded(
    ...[
      'artists',
      'teams',
      'creators',
      'content',
      'cards/groups',
      'cards/detail',
      'decks',
      'collections',
      'users',
      'albums',
      'tournaments',
      'forum',
    ].map(prefix => '/' + prefix + '/' + id),
  );
});
