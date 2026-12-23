import { z } from 'zod';

const term = z.string().trim().min(1).max(100);
const partial = term.min(2, 'Enter at least two characters.');
const id = z.string().trim().min(1).max(255);
const positive = z.coerce.number().int().positive().max(1_000_000);
const board = z.enum(['main', 'side']);
export const maxCardFilters = 20;
const cardFilter = z.strictObject({
  id,
  exclude: z.boolean().optional(),
  board: board.optional(),
  copies: z.number().int().min(1).max(100).optional(),
});
export type DeckCardFilter = z.infer<typeof cardFilter>;

const cardFilters = z
  .array(cardFilter)
  .min(1)
  .max(maxCardFilters)
  .superRefine((filters, ctx) => {
    const included = new Map<string, DeckCardFilter>();
    const excluded = new Map<string, DeckCardFilter>();
    for (const card of filters) {
      const list = card.exclude ? excluded : included;
      if (list.has(card.id)) {
        ctx.addIssue({ code: 'custom', message: 'Select each card only once per list.' });
        return;
      }
      list.set(card.id, card);
    }
    for (const [id, required] of included) {
      const banned = excluded.get(id);
      if (
        banned &&
        (!banned.board || banned.board === required.board) &&
        (banned.copies ?? 1) <= (required.copies ?? 1)
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'The same card cannot be required and excluded for those boards and quantities.',
        });
        return;
      }
    }
  });

// TanStack Router decodes arrays on page load. The HTTP API receives the same array as JSON.
const queryCardFilters = z.preprocess(value => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}, cardFilters);

export const searchParams = z
  .object({
    scope: z.enum(['all', 'tournaments', 'players', 'decks']).optional(),
    q: term.optional(),
    eventId: z.guid().optional(),
    event: partial.optional(),
    country: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
    place: partial.optional(),
    format: positive.optional(),
    season: positive.optional(),
    eventType: z.string().trim().min(1).max(50).optional(),
    attendance: positive.optional(),
    from: z.iso.date().optional(),
    until: z.iso.date().optional(),
    top: positive.optional(),
    player: id.optional(),
    exactPlayer: z.literal('yes').optional(),
    leader: id.optional(),
    base: id.optional(),
    cards: queryCardFilters.optional(),
    // Keep existing single-card links valid, including links on card detail pages.
    include: id.optional(),
    exclude: id.optional(),
    copies: positive.max(100).optional(),
    board: board.optional(),
    orderBy: z.enum(['name', 'recent', 'placement', 'attendance']).optional(),
    p: positive.max(10000).optional(),
  })
  .refine(
    s => !s.player || s.exactPlayer || s.player.length >= 2,
    'Enter at least two characters for a nickname.',
  )
  .refine(s => !s.from || !s.until || s.from <= s.until, 'Check the date range.')
  .refine(s => !s.include || s.include !== s.exclude, 'Select two different cards.')
  .refine(
    s => !s.cards || !(s.include || s.exclude || s.board || s.copies),
    'Use one card filter format at a time.',
  );

export type SearchParams = z.infer<typeof searchParams>;
export type SearchScope = NonNullable<SearchParams['scope']>;
export function getDeckCardFilters(s: SearchParams): DeckCardFilter[] {
  if (s.cards) return s.cards;
  const filters: DeckCardFilter[] = [];
  if (s.include) filters.push({ id: s.include, board: s.board, copies: s.copies });
  if (s.exclude) filters.push({ id: s.exclude, board: s.board, exclude: true });
  return filters;
}

export const searchQuery = searchParams
  .safeExtend({ quick: z.literal('yes').optional(), q: partial.optional() })
  .refine(s => (s.scope && s.scope !== 'all') || !!s.q, 'Enter a search term.');

export type EventHit = {
  kind: 'tournaments';
  id: string;
  name: string;
  eventType: string;
  date: string;
  location: string;
  city: string | null;
  venue: string | null;
  attendance: number;
  format: number;
  placement: number | null;
  appearance?: {
    wins: number;
    losses: number;
    draws: number;
    deckId: string | null;
    leader: string | null;
    secondLeader: string | null;
    base: string | null;
  };
};
export type PlayerHit = {
  kind: 'players';
  name: string;
  events: number;
  latest: string;
  best: number | null;
};
export type ProfileHit = { kind: 'profiles'; id: string; name: string };
export type DeckHit = {
  kind: 'decks';
  id: string;
  name: string;
  leader: string | null;
  secondLeader: string | null;
  base: string | null;
  author: string;
  format: number;
  date: string;
  placement: number | null;
  event: string | null;
  eventId: string | null;
  eventLocation: string | null;
  eventAttendance: number | null;
};
export type SearchHit = EventHit | PlayerHit | ProfileHit | DeckHit;
export type SearchGroup = { kind: SearchHit['kind']; items: SearchHit[]; more: boolean };
export type SearchResponse = { groups: SearchGroup[]; eventName?: string };
