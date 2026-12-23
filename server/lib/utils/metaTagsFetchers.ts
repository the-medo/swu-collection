import { and, asc, desc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { isUuid } from '../../../shared/lib/zod/uuid.ts';
import { CollectionType } from '../../../types/enums.ts';
import { db } from '../../db';
import { user } from '../../db/schema/auth-schema.ts';
import { cardPools } from '../../db/schema/card_pool.ts';
import { cardPoolDecks } from '../../db/schema/card_pool_deck.ts';
import { collection } from '../../db/schema/collection.ts';
import { creation, creatorProfile } from '../../db/schema/creator_hub.ts';
import { team } from '../../db/schema/team.ts';
import { userAlbum, userAlbumItem } from '../../db/schema/user_album.ts';
import { userFile } from '../../db/schema/user_file.ts';
import { getMergedCardList } from '../cards/cardListProvider.ts';
import { creationListSelection, publicCreation } from '../creators/list.ts';
import { readDecks } from '../decks/deckReferences.ts';
import { getForumThread } from '../discussions/forum.ts';
import { createUserFileStorage } from '../user-files/storage.ts';
import { type PageMetadata, previewImage, thumbnail } from './htmlTemplate.ts';

const creatorTabs = new Map([
  ['videos', 'Videos'],
  ['articles', 'Articles'],
  ['podcasts', 'Podcasts'],
  ['decks', 'Decks'],
  ['series', 'Series'],
  ['about', 'About'],
]);

export async function getCreatorMetaTags(slug: string, tab?: string): Promise<PageMetadata | null> {
  const label = tab && creatorTabs.get(tab);
  if ((tab && !label) || slug.length > 60) return null;
  const [row] = await db
    .select({ profile: creatorProfile.profile })
    .from(creatorProfile)
    .where(eq(creatorProfile.slug, slug));
  if (!row) return null;
  const { name, tagline, introduction, bannerUrl, avatarUrl } = row.profile;
  return {
    path: `/creators/${encodeURIComponent(slug)}${tab ? '/' + tab : ''}`,
    title: `${name} | ${label ?? 'Creator Profile'}`,
    description:
      tagline || introduction || `Explore Star Wars: Unlimited content from ${name} on SWUBase.`,
    image: previewImage(bannerUrl, avatarUrl),
    type: 'profile',
  };
}

export async function getCreationMetaTags(id: string): Promise<PageMetadata | null> {
  // Use the discovery projection and retention policy, never drafts or rich-text bodies.
  const { document, creator, author } = creationListSelection();
  const [row] = await db
    .select({ id: creation.id, document, creator, author })
    .from(creation)
    .leftJoin(creatorProfile, eq(creation.creatorId, creatorProfile.id))
    .leftJoin(user, eq(creation.authorId, user.id))
    .where(and(eq(creation.id, id), publicCreation()));
  if (!row) return null;
  const { title, summary, medium, coverUrl } = row.document;
  const publisher = row.creator?.name ?? row.author?.name;
  const kind = { article: 'article', video: 'video', audio: 'podcast', external: 'feature' }[
    medium
  ];
  return {
    path: `/content/${row.id}`,
    title: publisher ? `${title} | ${publisher}` : title,
    description:
      summary || `Star Wars: Unlimited ${kind}${publisher ? ' by ' + publisher : ''} on SWUBase.`,
    image: previewImage(coverUrl, row.creator?.avatarUrl),
    type: medium === 'article' ? 'article' : 'website',
  };
}

export async function getTeamMetaTags(key: string): Promise<PageMetadata | null> {
  const [row] = await db
    .select()
    .from(team)
    .where(
      and(eq(team.privacy, 'public'), isUuid(key) ? eq(team.id, key) : eq(team.shortcut, key)),
    );
  if (!row) return null;
  return {
    path: `/teams/${encodeURIComponent(row.shortcut || row.id)}`,
    title: `${row.name} | Team`,
    description:
      row.description?.trim() || `Meet ${row.name}, a Star Wars: Unlimited team on SWUBase.`,
    image: previewImage(row.logoUrl),
  };
}

export async function getDeckMetaTags(
  id: string,
  view?: 'limited' | 'article' | 'charts',
): Promise<PageMetadata | null> {
  if (!isUuid(id)) return null;
  // Anonymous reads also allow unlisted and folder-shared decks. Only public decks
  // (including public version links) may be advertised outside the app.
  const entry = (await readDecks([id], undefined, false)).decks[id];
  const deck = entry?.deck;
  if (deck?.public !== 1 || (view === 'limited' && !deck.cardPoolId)) return null;
  if (deck.cardPoolId) {
    const [pool] = await db
      .select({ id: cardPools.id })
      .from(cardPools)
      .innerJoin(cardPoolDecks, eq(cardPoolDecks.cardPoolId, cardPools.id))
      .where(
        and(
          eq(cardPoolDecks.deckId, id),
          eq(cardPoolDecks.visibility, 'public'),
          eq(cardPools.id, deck.cardPoolId),
          eq(cardPools.visibility, 'public'),
          eq(cardPools.status, 'ready'),
          isNull(cardPools.archivedAt),
        ),
      );
    if (!pool) return null;
  }
  const cards = await getMergedCardList();
  const leader = deck.leaderCardId1 && cards[deck.leaderCardId1];
  const base = deck.baseCardId && cards[deck.baseCardId];
  const pairing = leader && base ? `${leader.name} [${base.name}]` : '';
  const title = deck.name.trim() || pairing || 'Star Wars: Unlimited Deck';
  const tab =
    view === 'article' && !entry.reference.versionId
      ? 'Guide & Discussion'
      : view === 'charts'
        ? 'Charts'
        : undefined;
  return {
    path: deck.cardPoolId ? `/limited/deck/${id}` : `/decks/${id}${tab ? '?deckTab=' + view : ''}`,
    title: tab && !deck.cardPoolId ? `${title} | ${tab}` : title,
    description: [
      pairing,
      deck.description.trim() || 'Explore this Star Wars: Unlimited decklist and card breakdown.',
    ]
      .filter(Boolean)
      .join(' — '),
    image:
      leader && base
        ? `https://images.swubase.com/decks/${encodeURIComponent(leader.cardId)}_${encodeURIComponent(base.cardId)}.webp`
        : undefined,
  };
}

export async function getPoolMetaTags(id: string): Promise<PageMetadata | null> {
  if (!isUuid(id)) return null;
  const [pool] = await db
    .select()
    .from(cardPools)
    .where(
      and(
        eq(cardPools.id, id),
        eq(cardPools.visibility, 'public'),
        eq(cardPools.status, 'ready'),
        isNull(cardPools.archivedAt),
      ),
    );
  if (!pool) return null;
  return {
    path: `/limited/pool/${pool.id}/detail`,
    title: `${pool.name?.trim() || 'Limited'} | Card Pool`,
    description:
      pool.description?.trim() ||
      'View the cards and public deck builds for this Star Wars: Unlimited pool.',
    image: thumbnail('card-list'),
  };
}

export async function getCollectionMetaTags(id: string): Promise<PageMetadata | null> {
  const [row] = await db
    .select({
      id: collection.id,
      title: collection.title,
      description: collection.description,
      type: collection.collectionType,
      owner: user.displayName,
    })
    .from(collection)
    .innerJoin(user, eq(collection.userId, user.id))
    .where(and(eq(collection.id, id), eq(collection.public, true)));
  if (!row) return null;
  const [label, image] =
    row.type === CollectionType.WANTLIST
      ? ['Wantlist', 'wantlist']
      : row.type === CollectionType.OTHER
        ? ['Card List', 'card-list']
        : ['Collection', 'collection'];
  return {
    path: `/collections/${row.id}`,
    title: `${row.title} | ${label}`,
    description:
      row.description.trim() || `Star Wars: Unlimited ${label.toLowerCase()} by ${row.owner}.`,
    image: thumbnail(image),
  };
}

const userTabs = new Map([
  ['decks', 'Decks'],
  ['collections', 'Collections'],
  ['wantlists', 'Wantlists'],
  ['albums', 'Albums'],
  ['calendar', 'Calendar'],
  ['tournaments', 'Tournaments'],
]);

export async function getUserProfileMetaTags(
  id: string,
  tab: string | null,
): Promise<PageMetadata | null> {
  if (tab === 'galleries') tab = 'albums';
  if (tab !== null && !userTabs.has(tab)) return null;
  const [profile] = await db
    .select({ name: user.displayName })
    .from(user)
    .where(
      and(
        eq(user.id, id),
        or(isNull(user.banned), eq(user.banned, false)),
        tab === 'calendar' ? eq(user.calendarPrivacy, 'public') : undefined,
      ),
    );
  if (!profile) return null;
  const label = tab && tab !== 'decks' ? userTabs.get(tab) : undefined;
  return {
    path: `/users/${encodeURIComponent(id)}${label ? '?userTab=' + tab : ''}`,
    title: `${profile.name} | ${label ?? 'User Profile'}`,
    description: `View ${profile.name}’s public Star Wars: Unlimited ${label?.toLowerCase() ?? 'decks, collections and wantlists'} on SWUBase.`,
    image: thumbnail('user-profile'),
    type: 'profile',
  };
}

export async function getAlbumMetaTags(
  id: string,
  tournamentId?: string,
): Promise<PageMetadata | null> {
  // Only an image actually included in the public album can become its preview.
  const [album] = await db
    .select({
      id: userAlbum.id,
      title: userAlbum.title,
      description: userAlbum.description,
      cover: userFile.thumbnailKey,
    })
    .from(userAlbum)
    .leftJoin(userAlbumItem, eq(userAlbum.id, userAlbumItem.albumId))
    .leftJoin(
      userFile,
      and(eq(userFile.id, userAlbumItem.fileId), eq(userFile.userId, userAlbum.userId)),
    )
    .where(
      and(
        eq(userAlbum.id, id),
        eq(userAlbum.visibility, 'public'),
        tournamentId
          ? and(eq(userAlbum.tournamentId, tournamentId), isNotNull(userAlbumItem.fileId))
          : undefined,
      ),
    )
    .orderBy(
      desc(sql`${userAlbumItem.fileId} = ${userAlbum.coverFileId}`),
      asc(userAlbumItem.position),
      asc(userAlbumItem.fileId),
    )
    .limit(1);
  if (!album) return null;
  return {
    path: `/albums/${album.id}`,
    title: `${album.title} | Photo Album`,
    description:
      album.description.trim() || 'Explore this Star Wars: Unlimited community photo album.',
    image: album.cover ? createUserFileStorage().publicUrl(album.cover) : undefined,
  };
}

export async function getForumMetaTags(id: string): Promise<PageMetadata | null> {
  const thread = await getForumThread(id);
  if ('error' in thread) return null;
  return {
    path: `/forum/${thread.data.id}`,
    title: `${thread.data.title} | Forum`,
    description: `Join the Star Wars: Unlimited community discussion about “${thread.data.title}”.`,
  };
}
