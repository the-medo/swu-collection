import { isUuid } from '../../../shared/lib/zod/uuid.ts';
import { type PageMetadata, thumbnail } from './htmlTemplate.ts';
import {
  getAlbumMetaTags,
  getCollectionMetaTags,
  getCreationMetaTags,
  getCreatorMetaTags,
  getDeckMetaTags,
  getForumMetaTags,
  getPoolMetaTags,
  getTeamMetaTags,
  getUserProfileMetaTags,
} from './metaTagsFetchers.ts';
import {
  getArtistMetaTags,
  getCardDetailMetaTags,
  getGroupMetaTags,
  getSetMetaTags,
} from './cardMetaTags.ts';
import {
  getMetaMetaTags,
  getQualifierMetaTags,
  getTournamentMetaTags,
} from './tournamentMetaTags.ts';

const pages: Record<string, Omit<PageMetadata, 'path'>> = {
  '/': {
    title: 'Star Wars: Unlimited Meta Analysis & Deckbuilding',
    description:
      'Build decks, track your collection and explore Star Wars: Unlimited tournament results, card prices and community guides.',
  },
  '/about': {
    title: 'About SWUBase',
    description:
      'Learn how SWUBase helps Star Wars: Unlimited players build decks, manage their cards and prepare for tournaments.',
  },
  '/developers': {
    title: 'SWUBase for Developers',
    description:
      'Set up SWUBase locally, download development data and contribute to the Star Wars: Unlimited community project.',
  },
  '/support': {
    title: 'Support SWUBase',
    description:
      'Find out how to support the development and hosting of SWUBase tools for Star Wars: Unlimited players.',
  },
  '/privacy': {
    title: 'Privacy Policy',
    description:
      'Learn what information SWUBase collects, how it is used and how to manage your personal data.',
  },
  '/terms': {
    title: 'Terms of Service',
    description:
      'Read the terms for using SWUBase and sharing Star Wars: Unlimited content with the community.',
  },
  '/companion': {
    title: 'SWUBASE Companion | Help and privacy',
    description:
      'Help, privacy and support for SWUBASE Companion. Learn about sharing decks, playing with teammates, recording games and deleting replays.',
  },
  '/extension': {
    title: 'SWUBASE Companion for Karabast',
    description:
      'Install SWUBASE Companion for Chrome to play your decks on Karabast, invite teammates and review private replays.',
    noindex: true,
  },
  '/search': {
    title: 'Search SWUBase',
    description: 'Find Star Wars: Unlimited cards, tournaments, players and public decks.',
    image: thumbnail('search'),
  },
  '/cards/search': {
    title: 'Card Search',
    description:
      'Search the Star Wars: Unlimited card database by name, aspect, cost and traits. Browse card art, printings and prices.',
    image: thumbnail('search'),
  },
  '/cards/promos': {
    title: 'Promo and Special Cards',
    description:
      'Explore Star Wars: Unlimited promos, exclusive printings and special card treatments.',
    image: thumbnail('card-list'),
  },
  '/comparer': {
    title: 'Card Comparer',
    description:
      'Compare Star Wars: Unlimited cards side by side, including their costs, power, traits and abilities.',
    image: thumbnail('comparer'),
  },
  '/artists': {
    title: 'Card Artists',
    description:
      'Meet the illustrators of Star Wars: Unlimited and explore galleries of their card artwork.',
    image: thumbnail('search'),
  },
  '/creators': {
    title: 'Star Wars: Unlimited Creators',
    description:
      'Discover Star Wars: Unlimited writers, video creators and podcasters. Browse their channels, articles and decks.',
  },
  '/content': {
    title: 'Community Articles, Videos & Podcasts',
    description:
      'Read strategy guides, watch deck techs and listen to tournament coverage from Star Wars: Unlimited creators.',
  },
  '/forum': {
    title: 'Community Forum',
    description:
      'Discuss Star Wars: Unlimited strategy, deckbuilding and events with other players on SWUBase.',
  },
  '/teams': {
    title: 'Star Wars: Unlimited Teams',
    description:
      'Learn how to start a team, share decks with your testing group and prepare for Star Wars: Unlimited tournaments.',
  },
  '/battlefield-showcase': {
    title: 'Battlefield Showcase',
    description:
      'Browse Star Wars: Unlimited battlefield designs shared by the community and find ideas for your own layout.',
  },
  '/collections/public': {
    title: 'Public Collections',
    description:
      'Explore Star Wars: Unlimited card collections shared by players and find cards to trade.',
    image: thumbnail('collection'),
  },
  '/wantlists/public': {
    title: 'Public Wantlists',
    description:
      'See which Star Wars: Unlimited cards other collectors are looking for and find potential trades.',
    image: thumbnail('wantlist'),
  },
  '/decks/public': {
    title: 'Public Decks',
    description:
      'Browse Star Wars: Unlimited decks shared by the community. Find your next build by leader, base or format.',
  },
  '/limited': {
    title: 'Sealed Deck & Card Pools',
    description:
      'Open packs, build a Star Wars: Unlimited sealed deck and try the daily card pool challenge.',
    image: thumbnail('card-list'),
  },
  '/limited/public': {
    title: 'Public Card Pools',
    description:
      'Explore Star Wars: Unlimited card pools and see how other players build decks from limited selections.',
    image: thumbnail('card-list'),
  },
  '/tools': {
    title: 'Star Wars: Unlimited Tools',
    description:
      'Compare cards, convert decklists and find tools for playing and collecting Star Wars: Unlimited.',
  },
  '/tools/deck-format-converter': {
    title: 'Deck Format Converter',
    description:
      'Convert Star Wars: Unlimited decklists from Melee or plain text to JSON for importing and sharing.',
  },
  '/tournaments/featured': {
    title: 'Featured Tournaments',
    description:
      'Explore featured Star Wars: Unlimited events, winning decks and metagame analysis.',
    image: thumbnail('tournaments-featured'),
  },
  '/tournaments/all': {
    title: 'All Tournaments',
    description:
      'Search Star Wars: Unlimited tournaments by date, format and location. Explore results and decklists.',
    image: thumbnail('tournaments-all'),
  },
  '/tournaments/map': {
    title: 'Tournament Map',
    description:
      'Find Star Wars: Unlimited events near you and explore tournament locations around the world.',
    image: thumbnail('tournaments-all'),
  },
};

// Only match known public pages. In particular, never inherit a parent's preview
// for an edit, claim, import, team-only tab or arbitrary unmatched child path.
async function resolvePage(path: string, search: URLSearchParams): Promise<PageMetadata | null> {
  if (path === '/tournaments') path = '/tournaments/featured';
  if (path === '/meta') return getMetaMetaTags(search);
  if (path === '/tournaments/planetary-qualifiers') return getQualifierMetaTags(search);
  if (path === '/cards/promos' && search.has('promoGroup'))
    return getGroupMetaTags(search.get('promoGroup')!, search, true);
  if (path === '/support' && (search.has('supportRequest') || search.has('supportCheckout')))
    return null;
  if (path === '/content' && search.get('following') === 'true') return null;
  if (Object.hasOwn(pages, path)) return { ...pages[path], path };

  const parts = path.split('/');
  const [, section, rawId, tab, child] = parts;
  if (!rawId || parts.length > 5) return null;
  if (section === 'limited' && rawId === 'pool' && tab && child === 'detail')
    return getPoolMetaTags(tab);
  if (parts.length > 4 || tab === '') return null;

  const id = decodeURIComponent(rawId);
  if (section === 'creators') return getCreatorMetaTags(id, tab);
  if (section === 'users') {
    if (tab && tab !== 'calendar' && tab !== 'tournaments') return null;
    return getUserProfileMetaTags(id, tab ?? search.get('userTab'));
  }
  if (section === 'tournaments') return getTournamentMetaTags(id, tab, search);
  if (section === 'cards' && tab) {
    if (id === 'detail') return getCardDetailMetaTags(decodeURIComponent(tab), search);
    if (id === 'sets') return getSetMetaTags(tab, search);
    if (id === 'groups') return getGroupMetaTags(tab, search);
  }
  if (section === 'limited' && id === 'deck' && isUuid(tab)) return getDeckMetaTags(tab, 'limited');
  if (tab) return null;

  if (section === 'artists') return getArtistMetaTags(id, search);
  if (section === 'teams' && !search.has('teamTab')) return getTeamMetaTags(id);
  if (!isUuid(id)) return null;
  switch (section) {
    case 'decks': {
      const view = search.get('deckTab');
      if (search.get('deckArticleEdit') === 'true' || view === 'collection') return null;
      return getDeckMetaTags(id, view === 'article' || view === 'charts' ? view : undefined);
    }
    case 'collections':
      return getCollectionMetaTags(id);
    case 'content':
      return getCreationMetaTags(id);
    case 'forum':
      return getForumMetaTags(id);
    case 'albums':
    case 'galleries':
      return getAlbumMetaTags(id);
    default:
      return null;
  }
}

export async function matchRouteAndFetchMetaTags(
  path: string,
  search = new URLSearchParams(),
): Promise<PageMetadata | null> {
  try {
    return await resolvePage(path === '/' ? path : path.replace(/\/$/, ''), search);
  } catch (error) {
    // Metadata is optional. Do not log request URLs, query values or database contents.
    if (!(error instanceof URIError)) console.error('Unable to load public page metadata');
    return null;
  }
}
