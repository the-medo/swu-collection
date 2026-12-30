import { z } from 'zod';
import { discoverySchema } from '../../../../../shared/creators/contracts.ts';

// Only public browsing destinations belong in a return link. In particular, a
// copied URL must never redirect a reader to another origin or a private page.
const publicDestination = z
  .string()
  .max(4000)
  .refine(value => {
    if (!value.startsWith('/') || value.startsWith('//') || /[\\\s]/.test(value)) return false;
    const path = value.split(/[?#]/)[0];
    return /^\/(content\/?|creators\/?|creators\/[a-z0-9-]+(?:\/(videos|articles|podcasts|decks|series|about))?\/?)$/.test(
      path,
    );
  })
  .transform(value => new URL(value, 'https://swubase.invalid'));

const resultsPath = /^\/(content|creators)\/?$/;

function withReturnTo(url: URL, returnTo?: string) {
  if (returnTo) url.searchParams.set('returnTo', returnTo);
  else if (url.searchParams.has('returnTo')) url.searchParams.delete('returnTo');
  return url.pathname + url.search + url.hash;
}

// A profile returns only to the feed or directory. Older links may have
// wrapped those results in several profiles, so skip each validated wrapper.
export const creatorResultsReturnToSchema = publicDestination
  .transform(url => {
    while (!resultsPath.test(url.pathname)) {
      const returnTo = url.searchParams.get('returnTo');
      if (!returnTo) return undefined;
      const parent = publicDestination.safeParse(returnTo);
      if (!parent.success) return undefined;
      url = parent.data;
    }
    return withReturnTo(url);
  })
  .optional()
  .catch(undefined);

// A publication may additionally return through one filtered creator tab.
export const creatorReturnToSchema = publicDestination
  .transform(url => {
    const parent = url.searchParams.get('returnTo');
    if (!parent || resultsPath.test(url.pathname)) return withReturnTo(url);
    return withReturnTo(url, creatorResultsReturnToSchema.parse(parent));
  })
  .optional()
  .catch(undefined);

export const creatorDirectorySearchSchema = z.object({
  // Restore the query text from copied URLs; the API normalizes submitted searches.
  q: z.string().max(120).optional().catch(undefined),
  language: discoverySchema.shape.language.catch(undefined),
  tags: discoverySchema.shape.tags.catch(undefined),
  page: discoverySchema.shape.page.catch(1),
});
export type CreatorDirectorySearch = z.infer<typeof creatorDirectorySearchSchema>;
