import type { CanvasBackup, CanvasClipboard } from './canvas';
import Dexie from 'dexie';
import type { Table } from 'dexie';
import type { TournamentDecksStore, TournamentMatchesStore } from './tournament';
import type { CardVariantPriceStore, CardVariantPriceFetchListStore } from './cardPrices';
import type { UserSettingsStore } from './userSettings';
import type { CollectionStore, CollectionCardsStore } from './collections';
import type { CardListCacheStore } from './cardList';
import type { TournamentMapDay, TournamentMapState } from './tournamentMap';
import type { MapTournament } from '../../../types/TournamentMap.ts';

export class SwuBaseDB extends Dexie {
  // Tables
  canvasBackups!: Table<CanvasBackup, string>;
  canvasClipboard!: Table<CanvasClipboard, string>;
  tournamentDecks!: Table<TournamentDecksStore>;
  tournamentMatches!: Table<TournamentMatchesStore>;
  cardVariantPrices!: Table<CardVariantPriceStore>;
  cardVariantPriceFetchList!: Table<CardVariantPriceFetchListStore>;
  userSettings!: Table<UserSettingsStore>;
  dailySnapshots!: Table<import('./dailySnapshots').DailySnapshotDay>;
  collections!: Table<CollectionStore>;
  collectionCards!: Table<CollectionCardsStore>;
  cardListCache!: Table<CardListCacheStore>;
  gameResults!: Table<import('./gameResults').GameResultStore>;
  mapTournaments!: Table<MapTournament, string>;
  tournamentMapDays!: Table<TournamentMapDay, string>;
  tournamentMapState!: Table<TournamentMapState, string>;

  constructor() {
    super('SwuBaseDB');
    this.version(1).stores({
      tournamentDecks: 'id', // Primary key is tournamentId
      tournamentMatches: 'id', // Primary key is tournamentId
    });

    this.version(2).stores({
      tournamentDecks: 'id', // Primary key is tournamentId
      tournamentMatches: 'id', // Primary key is tournamentId
      cardVariantPrices: 'id, cardId, variantId, sourceType, fetchedAt', // Composite key + indexes
      cardVariantPriceFetchList: 'id, cardId, variantId, addedAt', // Composite key + indexes
    });

    this.version(3).stores({
      tournamentDecks: 'id', // Primary key is tournamentId
      tournamentMatches: 'id', // Primary key is tournamentId
      cardVariantPrices: 'id, cardId, variantId, sourceType, fetchedAt', // Composite key + indexes
      cardVariantPriceFetchList: 'id, cardId, variantId, addedAt', // Composite key + indexes
      userSettings: 'key', // Primary key is the setting key
    });

    // v4: daily snapshots cached by date
    this.version(4).stores({
      tournamentDecks: 'id',
      tournamentMatches: 'id',
      cardVariantPrices: 'id, cardId, variantId, sourceType, fetchedAt',
      cardVariantPriceFetchList: 'id, cardId, variantId, addedAt',
      userSettings: 'key',
      dailySnapshots: 'date', // Primary key is date (YYYY-MM-DD)
    });

    // v5: collections and collection cards per collection
    this.version(5).stores({
      tournamentDecks: 'id',
      tournamentMatches: 'id',
      cardVariantPrices: 'id, cardId, variantId, sourceType, fetchedAt',
      cardVariantPriceFetchList: 'id, cardId, variantId, addedAt',
      userSettings: 'key',
      dailySnapshots: 'date',
      collections: 'id', // Primary key is collection id
      collectionCards: 'collectionId', // Primary key is collectionId; value holds array of cards
    });

    // v6: migrate Deck.public from boolean to integer (true->1, false->0) in cached tournamentDecks
    this.version(6)
      .stores({
        tournamentDecks: 'id',
        tournamentMatches: 'id',
        cardVariantPrices: 'id, cardId, variantId, sourceType, fetchedAt',
        cardVariantPriceFetchList: 'id, cardId, variantId, addedAt',
        userSettings: 'key',
        dailySnapshots: 'date',
        collections: 'id', // Primary key is collection id
        collectionCards: 'collectionId', // Primary key is collectionId; value holds array of cards
      })
      .upgrade(async tx => {
        const table = tx.table('tournamentDecks');
        await table.toCollection().modify((record: any) => {
          if (record?.decks && Array.isArray(record.decks)) {
            record.decks.forEach((item: any) => {
              const deck = item?.deck;
              if (deck && typeof deck.public !== 'number') {
                if (deck.public === true || deck.public === 'true') {
                  deck.public = 1;
                } else if (deck.public === false || deck.public === 'false') {
                  deck.public = 0;
                }
              }
            });
          }
        });

        const table2 = tx.table('dailySnapshots');
        await table2.toCollection().modify((record: any) => {
          const sections = record?.sections;
          if (sections && typeof sections === 'object') {
            const recent = sections['recent-tournaments'];
            const payload = recent?.data;
            const tournaments = payload?.tournaments;
            if (Array.isArray(tournaments)) {
              tournaments.forEach((t: any) => {
                const deck = t?.deck;
                if (deck && typeof deck.public !== 'number') {
                  if (deck.public === true || deck.public === 'true') {
                    deck.public = 1;
                  } else if (deck.public === false || deck.public === 'false') {
                    deck.public = 0;
                  }
                }
              });
            }
          }
        });
      });

    // v7: card list cache moved from localStorage to IndexedDB
    this.version(7).stores({
      tournamentDecks: 'id',
      tournamentMatches: 'id',
      cardVariantPrices: 'id, cardId, variantId, sourceType, fetchedAt',
      cardVariantPriceFetchList: 'id, cardId, variantId, addedAt',
      userSettings: 'key',
      dailySnapshots: 'date',
      collections: 'id',
      collectionCards: 'collectionId',
      cardListCache: 'key', // key-value store for card list data and version
    });

    // v8: game results table for caching user/team game data
    // scopeId is either the userId (for personal games) or teamId (for team games)
    this.version(8).stores({
      tournamentDecks: 'id',
      tournamentMatches: 'id',
      cardVariantPrices: 'id, cardId, variantId, sourceType, fetchedAt',
      cardVariantPriceFetchList: 'id, cardId, variantId, addedAt',
      userSettings: 'key',
      dailySnapshots: 'date',
      collections: 'id',
      collectionCards: 'collectionId',
      cardListCache: 'key',
      gameResults:
        '[scopeId+id], [scopeId+updatedAt], [scopeId+deckId], [scopeId+format], [scopeId+leaderCardId], [scopeId+leaderCardId+baseCardKey]',
    });

    // v9: split card-list cache into independent official and preview entries.
    this.version(9)
      .stores({
        tournamentDecks: 'id',
        tournamentMatches: 'id',
        cardVariantPrices: 'id, cardId, variantId, sourceType, fetchedAt',
        cardVariantPriceFetchList: 'id, cardId, variantId, addedAt',
        userSettings: 'key',
        dailySnapshots: 'date',
        collections: 'id',
        collectionCards: 'collectionId',
        cardListCache: 'key',
        gameResults:
          '[scopeId+id], [scopeId+updatedAt], [scopeId+deckId], [scopeId+format], [scopeId+leaderCardId], [scopeId+leaderCardId+baseCardKey]',
      })
      .upgrade(async tx => {
        const cardListCache = tx.table('cardListCache');
        await cardListCache.delete('swubase-card-list');
        await cardListCache.delete('swubase-card-list-version');
      });

    // Results updated by backfills still belong to the date they were played.
    this.version(10).stores({
      tournamentDecks: 'id',
      tournamentMatches: 'id',
      cardVariantPrices: 'id, cardId, variantId, sourceType, fetchedAt',
      cardVariantPriceFetchList: 'id, cardId, variantId, addedAt',
      userSettings: 'key',
      dailySnapshots: 'date',
      collections: 'id',
      collectionCards: 'collectionId',
      cardListCache: 'key',
      gameResults:
        '[scopeId+id], [scopeId+createdAt], [scopeId+updatedAt], [scopeId+deckId], [scopeId+format], [scopeId+leaderCardId], [scopeId+leaderCardId+baseCardKey]',
    });

    // Unreleased map cache: tournaments indexed by event date and daily sync coverage.
    this.version(11).stores({
      tournamentDecks: 'id',
      tournamentMatches: 'id',
      cardVariantPrices: 'id, cardId, variantId, sourceType, fetchedAt',
      cardVariantPriceFetchList: 'id, cardId, variantId, addedAt',
      userSettings: 'key',
      dailySnapshots: 'date',
      collections: 'id',
      collectionCards: 'collectionId',
      cardListCache: 'key',
      gameResults:
        '[scopeId+id], [scopeId+createdAt], [scopeId+updatedAt], [scopeId+deckId], [scopeId+format], [scopeId+leaderCardId], [scopeId+leaderCardId+baseCardKey]',
      mapTournaments: 'id, date, updatedAt',
      tournamentMapDays: 'date',
      tournamentMapState: 'key',
    });

    this.version(12).stores({
      tournamentDecks: 'id',
      tournamentMatches: 'id',
      cardVariantPrices: 'id, cardId, variantId, sourceType, fetchedAt',
      cardVariantPriceFetchList: 'id, cardId, variantId, addedAt',
      userSettings: 'key',
      dailySnapshots: 'date',
      collections: 'id',
      collectionCards: 'collectionId',
      cardListCache: 'key',
      gameResults:
        '[scopeId+id], [scopeId+createdAt], [scopeId+updatedAt], [scopeId+deckId], [scopeId+format], [scopeId+leaderCardId], [scopeId+leaderCardId+baseCardKey]',
      mapTournaments: 'id, date, updatedAt',
      tournamentMapDays: 'date',
      tournamentMapState: 'key',
      canvasBackups: 'session, [userId+canvasId], updatedAt',
      canvasClipboard: 'userId, updatedAt',
    });
  }
}

// Create a db instance
export const db = new SwuBaseDB();
