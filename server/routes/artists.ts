import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { asc, inArray } from 'drizzle-orm';
import type { AuthExtension } from '../auth/auth.ts';
import { db } from '../db';
import { artist, artistAlias, artistLink } from '../db/schema/artist.ts';
import { getArtistShowcase } from '../lib/artists/showcase.ts';
import { isArtistLinkUrl } from '../../shared/lib/artists.ts';
import {
  artistParamsSchema,
  type ArtistIdentity,
  type ArtistShowcase,
} from '../../types/Artist.ts';

export const artistsRoute = new Hono<AuthExtension>()
  .get('/', async c => {
    const profiles = await db.select({ key: artist.key, name: artist.name }).from(artist);
    const aliases = await db.select().from(artistAlias);
    const aliasKeys = new Set(aliases.map(alias => alias.key));
    const data: ArtistIdentity[] = profiles
      .filter(profile => !aliasKeys.has(profile.key))
      .map(profile => ({
        ...profile,
        creditKeys: [
          profile.key,
          ...aliases
            .filter(alias => alias.canonicalKey === profile.key)
            .map(alias => alias.key)
            .sort(),
        ],
      }));
    return c.json({ data });
  })
  .get('/:artistKey', zValidator('param', artistParamsSchema), async c => {
    const { artistKey } = c.req.valid('param');
    const showcase = await getArtistShowcase(artistKey);
    if (!showcase) return c.json({ message: 'Artist not found' }, 404);
    const { profiles, profile, identity } = showcase;
    const links = profiles.length
      ? await db
          .select({
            id: artistLink.id,
            artistId: artistLink.artistId,
            label: artistLink.label,
            url: artistLink.url,
          })
          .from(artistLink)
          .where(
            inArray(
              artistLink.artistId,
              profiles.map(profile => profile.id),
            ),
          )
          .orderBy(asc(artistLink.position), asc(artistLink.id))
      : [];

    const seenUrls = new Set<string>();
    const publicLinks = links
      .sort((a, b) => Number(b.artistId === profile?.id) - Number(a.artistId === profile?.id))
      .filter(link => {
        if (!isArtistLinkUrl(link.url) || seenUrls.has(link.url)) return false;
        seenUrls.add(link.url);
        return true;
      })
      .map(({ id, label, url }) => ({ id, label, url }));
    const data: ArtistShowcase = { ...identity, links: publicLinks };
    return c.json({ data });
  });
