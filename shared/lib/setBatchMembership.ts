import type { CardPriceBatch } from './cardGroupBatches.ts';

export async function getBatchMembershipHash(batch: CardPriceBatch): Promise<string> {
  const members = (
    'groupId' in batch
      ? batch.variantIds.map(id => JSON.stringify([id, batch.finish]))
      : batch.printings.map(({ card, variant }) =>
          JSON.stringify([card.cardId, variant.variantId, batch.variant]),
        )
  ).sort();
  const data = new TextEncoder().encode(JSON.stringify(members));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

// Preserve the existing set helper for consumers of the set-only contract.
export const getSetBatchMembershipHash = getBatchMembershipHash;
