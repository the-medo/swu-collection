import { invalidateDeckDiscussion } from './discussionCache.ts';
import { expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { deckKeys } from './queryKeys.ts';
import {
  acknowledgeEdit,
  deckRevision,
  deckWriteOptions,
  invalidateDeckHistory,
} from './deckWrites.ts';
import { resetDeniedDeckAccess } from './deckAccessCache.ts';

test('version caches follow parent edits and denied reads clear history only for the affected viewer', async () => {
  const client = new QueryClient();
  for (const viewer of ['owner', 'reader']) {
    client.setQueryData(deckKeys.detail('version', viewer), {
      reference: { deckId: 'parent', versionId: 'version' },
    });
    client.setQueryData(deckKeys.cards('version', viewer), { data: [] });
    client.setQueryData([...deckKeys.history('parent', viewer), 'page', 0], { entries: [] });
  }
  client.setQueryData(deckKeys.detail('other', 'owner'), {
    reference: { deckId: 'another', versionId: 'other' },
  });
  invalidateDeckHistory(client, 'parent');
  expect(client.getQueryState(deckKeys.cards('version', 'reader'))?.isInvalidated).toBe(true);
  expect(client.getQueryState(deckKeys.detail('other', 'owner'))?.isInvalidated).toBe(false);
  await resetDeniedDeckAccess(client, 'version', 'reader');
  expect(client.getQueryData([...deckKeys.history('parent', 'reader'), 'page', 0])).toBeUndefined();
  expect(client.getQueryData([...deckKeys.history('parent', 'owner'), 'page', 0])).toBeDefined();
  client.clear();
});

test('serialized writes advance only the editing viewer and reject mixed revisions', () => {
  const client = new QueryClient();
  for (const viewer of ['owner', 'editor']) {
    client.setQueryData(deckKeys.detail('id', viewer), { deck: { updatedAt: 'a' } });
    client.setQueryData(deckKeys.cards('id', viewer), { data: [], updatedAt: 'a' });
  }
  expect(deckWriteOptions('id', 'owner').scope.id).not.toEqual(
    deckWriteOptions('id', 'editor').scope.id,
  );
  acknowledgeEdit(client, 'id', 'owner', 'b');
  expect(deckRevision(client, 'id', 'owner')).toBe('b');
  expect(deckRevision(client, 'id', 'editor')).toBe('a');
  client.setQueryData(deckKeys.cards('id', 'editor'), { data: [], updatedAt: 'b' });
  expect(() => deckRevision(client, 'id', 'editor')).toThrow('Refresh');
  client.clear();
});

test('saving a guide refreshes both deck revisions and the version history', async () => {
  const client = new QueryClient();
  const keys = [
    deckKeys.detail('deck', 'editor'),
    deckKeys.cards('deck', 'editor'),
    [...deckKeys.history('deck', 'editor'), 'page', 0],
  ];
  for (const key of keys) client.setQueryData(key, {});
  await invalidateDeckDiscussion(client, 'deck', true);
  for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  client.clear();
});
