import { z } from 'zod';
import type { Deck } from '../server/db/schema/deck.ts';
import type { DeckCard } from '../server/db/schema/deck_card.ts';

export const metadataFields = [
  'name',
  'description',
  'format',
  'leaderCardId1',
  'leaderCardId2',
  'baseCardId',
] as const;
export type VersionMetadata = Pick<Deck, (typeof metadataFields)[number]>;
export type VersionCard = Omit<DeckCard, 'deckId'>;

export interface DeckReference {
  deckId: string;
  versionId: string | null;
  number: number | null;
  previousId?: string;
  nextId?: string;
  kind: 'parent' | 'open' | 'saved';
}

export interface VersionDiff {
  metadata: {
    field: keyof VersionMetadata;
    before: string | number | null;
    after: string | number | null;
  }[];
  cards: { cardId: string; board: number; before: VersionCard | null; after: VersionCard | null }[];
}

export interface VersionEntry {
  id: string;
  number: number;
  savedAt: string | null;
  savedBy: string | null;
  automatic: boolean;
  changeNote: string | null;
  diff: VersionDiff | null;
  cardChanges: number;
  metadataChanges: number;
}

export const zDeckParam = z.object({ id: z.guid().toLowerCase() });
export const zVersionParam = zDeckParam.extend({ versionId: z.guid().toLowerCase() });
const changeNote = z.string().trim().max(500);
export const zSaveVersion = z.object({
  expectedUpdatedAt: z.iso.datetime(),
  expectedVersionId: z.guid().nullable(),
  changeNote: changeNote.optional(),
});
export type SaveVersion = z.infer<typeof zSaveVersion>;

export const zUpdateVersionNote = z.object({
  changeNote,
  expectedChangeNote: z.string().max(500).nullable(),
});
export type UpdateVersionNote = z.infer<typeof zUpdateVersionNote>;
