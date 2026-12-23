import { and, desc, eq } from 'drizzle-orm';
import { isUuid } from '../../../shared/lib/zod/uuid.ts';
import { PREMIER_FORMAT_ID } from '../../../types/Format.ts';
import { db } from '../../db';
import { meta } from '../../db/schema/meta.ts';
import { tournament } from '../../db/schema/tournament.ts';
import { tournamentDeck } from '../../db/schema/tournament_deck.ts';
import { tournamentGroup } from '../../db/schema/tournament_group.ts';
import { tournamentType } from '../../db/schema/tournament_type.ts';
import { type PageMetadata, thumbnail } from './htmlTemplate.ts';
import { getAlbumMetaTags, getDeckMetaTags } from './metaTagsFetchers.ts';

const analysisTabs = {
  meta: ['Meta Analysis', 'Explore the most popular leaders and bases'],
  matchups: ['Matchups', 'Compare head-to-head records and matchup win rates'],
  decks: ['Decks', 'Browse decklists and tournament finishes'],
  'card-stats': [
    'Card Stats',
    'See which cards players brought in their main decks and sideboards',
  ],
};
const tournamentTabs = new Map(
  Object.entries({
    ...analysisTabs,
    details: ['Details', 'Find event details, standings and the playoff bracket'],
    photos: ['Photos', 'Browse community photo albums'],
    'community-content': ['Community content', 'Discover articles, videos and tournament reports'],
  }),
);
const metaTabs = new Map(
  Object.entries({
    ...analysisTabs,
    tournaments: ['Tournaments', 'Explore events and results'],
  }),
);

export async function getTournamentMetaTags(
  id: string,
  tab = 'details',
  search: URLSearchParams,
): Promise<PageMetadata | null> {
  const section = tournamentTabs.get(tab);
  if (!isUuid(id) || !section) return null;
  const deckId = search.get('maDeckId');
  if (tab === 'decks' && deckId) {
    if (!isUuid(deckId)) return null;
    const [entry] = await db
      .select({ id: tournamentDeck.deckId })
      .from(tournamentDeck)
      .where(and(eq(tournamentDeck.tournamentId, id), eq(tournamentDeck.deckId, deckId)));
    return entry ? getDeckMetaTags(entry.id) : null;
  }

  const albumId = search.get('eventAlbum');
  if (tab === 'photos' && isUuid(albumId)) return getAlbumMetaTags(albumId, id);

  const [event] = await db
    .select({
      id: tournament.id,
      name: tournament.name,
      location: tournament.location,
      date: tournament.date,
      attendance: tournament.attendance,
      type: tournamentType.name,
    })
    .from(tournament)
    .innerJoin(tournamentType, eq(tournament.type, tournamentType.id))
    .where(eq(tournament.id, id));
  if (!event) return null;
  const [label, action] = section;
  const context = [
    event.type,
    event.location,
    event.date.toISOString().slice(0, 10),
    event.attendance > 0 && `${event.attendance} players`,
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    path: `/tournaments/${event.id}/${tab}`,
    title: `${event.name} - ${label}`,
    description: `${action} for ${event.name}. Star Wars: Unlimited · ${context}.`,
    image: `https://images.swubase.com/tournament/${event.id}.webp`,
  };
}

function positiveId(value: string) {
  return /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647 ? Number(value) : undefined;
}

export async function getMetaMetaTags(search: URLSearchParams): Promise<PageMetadata | null> {
  const page = search.get('page') ?? 'meta';
  const section = metaTabs.get(page);
  const formatId = positiveId(search.get('formatId') ?? String(PREMIER_FORMAT_ID));
  const metaId = positiveId(search.get('metaId') ?? '');
  if (!section || !formatId || (search.has('metaId') && !metaId)) return null;

  const groupId = search.get('maTournamentGroupId');
  let group;
  if (groupId) {
    if (!isUuid(groupId)) return null;
    [group] = await db
      .select()
      .from(tournamentGroup)
      .where(and(eq(tournamentGroup.id, groupId), eq(tournamentGroup.visible, true)));
    if (!group) return null;
  }
  const id = group?.metaId ?? metaId;
  const [season] = await db
    .select()
    .from(meta)
    .where(and(eq(meta.format, formatId), id ? eq(meta.id, id) : undefined))
    .orderBy(desc(meta.date))
    .limit(1);
  if (!season) return null;
  const deckId = search.get('maDeckId');
  if (page === 'decks' && deckId) return getDeckMetaTags(deckId);

  const query = new URLSearchParams({ metaId: String(season.id), page });
  if (formatId !== PREMIER_FORMAT_ID) query.set('formatId', String(formatId));
  if (group) query.set('maTournamentGroupId', group.id);
  const subject = group ? `${group.name} · ${season.name}` : season.name;
  const [label, action] = section;
  // Later seasons don't have set-specific versions of the analysis thumbnails.
  const prefix = ['sor', 'shd', 'twi', 'jtl', 'lof', 'sec'].includes(season.set)
    ? `sets/${season.set}/`
    : '';
  return {
    path: `/meta?${query}`,
    title: `${label} - ${subject}`,
    description: `${action} in the Star Wars: Unlimited ${subject} metagame.`,
    image: thumbnail(`${prefix}meta_${page === 'tournaments' ? 'meta' : page}`),
  };
}

export async function getQualifierMetaTags(search: URLSearchParams): Promise<PageMetadata | null> {
  const week = search.get('weekId');
  let metaId = positiveId(search.get('metaId') ?? '');
  if (search.has('metaId') && !metaId) return null;
  let label = 'Planetary Qualifiers';
  let image = 'tournaments-planetary-qualifiers';
  if (week === 'wtw') {
    label = 'Planetary Qualifiers · Week-to-week Meta Shifts';
    image = 'pq-meta-week-to-week';
  } else if (week === 'all') {
    label = 'Planetary Qualifiers · All Weeks';
    image = 'pq-meta-all-weeks';
  } else if (week) {
    if (!isUuid(week)) return null;
    // The public PQ page uses non-featured groups named exactly "PQ Week N".
    // Never use an arbitrary hidden group's name or description.
    const [group] = await db
      .select({ name: tournamentGroup.name, metaId: tournamentGroup.metaId })
      .from(tournamentGroup)
      .where(eq(tournamentGroup.id, week));
    const number = group?.name.match(/^PQ Week (\d+)$/)?.[1];
    if (!number || !group.metaId || (metaId && metaId !== group.metaId)) return null;
    metaId = group.metaId;
    label = `Planetary Qualifiers · Week ${number}`;
    // The CDN has numbered artwork for weeks 1–12.
    if (/^([1-9]|1[0-2])$/.test(number)) image = `pq-meta-week-${number}`;
  }
  const query = new URLSearchParams();
  if (metaId) {
    const [season] = await db.select({ name: meta.name }).from(meta).where(eq(meta.id, metaId));
    if (!season) return null;
    label += ` · ${season.name}`;
    query.set('metaId', String(metaId));
  }
  if (week) query.set('weekId', week);
  return {
    path: '/tournaments/planetary-qualifiers' + (query.size ? '?' + query : ''),
    title: label,
    description: `Explore results, qualifying decks and metagame trends for Star Wars: Unlimited ${label}.`,
    image: thumbnail(image),
  };
}
