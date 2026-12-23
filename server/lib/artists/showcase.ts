import { asc, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { artist, artistAlias } from '../../db/schema/artist.ts';
import { getMergedCardList } from '../cards/cardListProvider.ts';
import { getArtistPrintings } from '../../../shared/lib/artists.ts';

export async function getArtistShowcase(artistKey: string) {
  const [alias] = await db.select().from(artistAlias).where(eq(artistAlias.key, artistKey));
  const key = alias?.canonicalKey ?? artistKey;
  const aliases = await db.select().from(artistAlias).where(eq(artistAlias.canonicalKey, key));
  const creditKeys = [key, ...aliases.map(alias => alias.key).sort()];
  const profiles = await db
    .select()
    .from(artist)
    .where(inArray(artist.key, creditKeys))
    .orderBy(asc(artist.key));
  const profile = profiles.find(profile => profile.key === key);
  // Hidden duplicate treatments still establish an artist's catalog identity.
  const printings = getArtistPrintings(await getMergedCardList(), key, {
    includeDuplicates: true,
    creditKeys,
  });
  if (!profile && !printings.length) return null;
  return {
    profiles,
    profile,
    printings,
    identity: {
      key,
      creditKeys,
      name: profile?.name ?? printings[0].variant.artist.trim(),
      biography:
        profile?.biography || profiles.find(profile => profile.biography)?.biography || null,
    },
  };
}
