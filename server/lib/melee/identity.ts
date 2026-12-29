import { meleeUsernameSchema } from '../../../shared/lib/meleeConnection.ts';

export function meleeAccountGuid(photo: unknown): string | undefined {
  if (typeof photo !== 'string') return;
  const id = photo
    .match(
      /^https:\/\/cdn\.melee\.gg\/userphotos\/userprofiles\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jpg(?:\?[^#\s]*)?$/i,
    )?.[1]
    ?.toLowerCase();
  if (id && id !== '00000000-0000-0000-0000-000000000000') return id;
}

export type Entrant = {
  entrantId: number | null;
  username: string | null;
  label: string;
};

export function readEntrant(player: {
  ID?: unknown;
  Username?: unknown;
  DisplayName?: unknown;
}): Entrant {
  const id = player.ID;
  const username = meleeUsernameSchema.safeParse(player.Username).data ?? null;
  return {
    entrantId:
      typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : null,
    username,
    label: typeof player.DisplayName === 'string' ? player.DisplayName.trim() : (username ?? ''),
  };
}

export type AccountEvidence = {
  guid: string;
  username: string;
  source: 'decklist' | 'details';
};

export function detailsIdentity(details: {
  username?: unknown;
  profileImageSource?: unknown;
}): AccountEvidence | undefined {
  const guid = meleeAccountGuid(details?.profileImageSource);
  const username = meleeUsernameSchema.safeParse(details?.username).data;
  if (guid && username) return { guid, username, source: 'details' };
}

export function decklistIdentity(
  document: Document,
  tournamentId: string,
): AccountEvidence | undefined {
  const authorImages = document.querySelectorAll('a[href] > img.decklist-profile-image');
  if (authorImages.length !== 1) return;
  const event = document.querySelector('input#tournament-id-field')?.getAttribute('value');
  if (event && event !== tournamentId) return;
  const image = authorImages[0]!;
  const link = image.parentElement?.getAttribute('href');
  const username = link?.match(
    /^(?:https:\/\/melee\.gg)?\/Profile\/Index\/([a-z0-9_-]{1,100})\/?$/i,
  )?.[1];
  const guid = meleeAccountGuid(image.getAttribute('src'));
  const alt = image.getAttribute('alt')?.trim();
  if (!guid || !username || (alt && alt.toLowerCase() !== username.toLowerCase())) return;
  return { guid, username, source: 'decklist' };
}
