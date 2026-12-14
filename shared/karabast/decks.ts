/** The picker sees only this summary. Fetch list contents separately for previews or selection. */
export type DeckChoice = {
  id: string;
  name: string;
  owned: boolean;
  versionId?: string;
  versionNumber?: number;
  favorite: boolean;
  folderId: string | null;
  leader: string;
  base: string;
  format: string;
  artwork: { leader: string | null; second: string | null; base: string | null };
  aspects: string[];
};
export const deckPageSize = 24;
export type DeckQuery = {
  folder: string;
  search: string;
  format: string;
  lastUsed?: string;
  offset: number;
};
export type DeckPage = { decks: DeckChoice[]; nextOffset: number | null };
export type DeckLibrary = {
  counts: Record<string, number>;
  formats: string[];
  folders: { id: string; parentId: string | null; name: string }[];
  decks: DeckChoice[];
  recentIds: string[];
  lastPlayedId: string | null;
};
export type TopCut = {
  id: string;
  name: string;
  date: string;
  country: string | null;
  attendance: number;
  size: number;
  entries: { deckId: string; placement: number; player: string | null; record: string }[];
};
export type TournamentLibrary = {
  meta: string;
  events: TopCut[];
  decks: DeckChoice[];
};
export type DeckListItem = { board: number; name: string; count: number; image: string | null };

/** Public results only. The picker resolves deck links from the event's available lists. */
export type CutMatch = {
  p1Username: string;
  p2Username: string | null;
  gameWin: number;
  gameLose: number;
  gameDraw: number;
  winnerUsername: string | null;
};
export type CutBracket = CutMatch[][];
