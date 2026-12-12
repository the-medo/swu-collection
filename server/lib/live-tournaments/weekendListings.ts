import { parseHTML } from 'linkedom';
import { z } from 'zod';
import type { WeekendListing } from '../../../types/TournamentMeleeIds.ts';
import { getTournamentWeekendWindow } from './tournamentWeekendMaintenance.ts';

function meleeId(url: string) {
  return /^https:\/\/(?:www\.)?melee\.gg\/Tournament\/View\/([1-9]\d{0,14})\/?(?:[?#].*)?$/i.exec(
    url,
  )?.[1];
}

// Read the serialized table data, including rows beyond the first visible page.
// Only decode JSON. Never execute embedded scripts or follow arbitrary links.
function listingRows(html: string): unknown[] {
  const { document } = parseHTML(html);
  let payload = '';
  for (const script of document.querySelectorAll('script')) {
    const chunk = script.textContent?.trim().match(/^self\.__next_f\.push\((\[1,.*\])\);?$/s);
    if (chunk) payload += JSON.parse(chunk[1])[1];
  }
  for (const line of payload.split('\n')) {
    if (!line.includes('"lignes":[')) continue;
    let rows: unknown[] | undefined;
    JSON.parse(line.slice(line.indexOf(':') + 1), (field, value) => {
      if (field === 'lignes' && Array.isArray(value)) rows = value;
      return value;
    });
    if (rows) return rows;
  }
  throw new Error('Unrecognized listing table');
}

const resultDate = z.object({ date: z.iso.date() });
const result = resultDate.extend({
  nom: z.string(),
  href: z.string().regex(/^\/event\/[\w%-]+\/$/),
  niveau: z.object({ nom: z.string() }),
  pays: z.object({ nom: z.string() }),
});

type ResultRow = z.infer<typeof result>;
type EventDetails = Pick<WeekendListing, 'meleeId' | 'venue' | 'city'>;
const detailsCache = new Map<string, { until: number; details: EventDetails }>();

function eventLocation(html: string): EventDetails | null {
  const { document } = parseHTML(html);
  const location = Array.from(document.querySelectorAll('dt')).find(
    label => label.textContent?.trim() === 'Location',
  )?.nextElementSibling;
  if (!location) throw new Error('Unrecognized event detail');
  const id = Array.from(location.querySelectorAll('a[href]'), link =>
    meleeId(link.getAttribute('href') ?? ''),
  ).find(Boolean);
  if (!id) return null;
  const [venue, address] = (location.textContent ?? '').split('·').map(text => text.trim());
  return {
    meleeId: id,
    venue: venue ?? '',
    city: address?.split(',')[0].trim() ?? '',
  };
}

class PageTooLarge extends Error {}

async function readPage(url: URL, deadline: AbortSignal) {
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.any([deadline, AbortSignal.timeout(6000)]),
    headers: { Accept: 'text/html' },
  });
  if (!response.ok || !response.body) throw new Error('Listing unavailable');
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4_000_000) {
      await reader.cancel();
      throw new PageTooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

type Lookup = { checked: number; listings: WeekendListing[]; warning: string | null };
async function loadListings(url: URL, date: string): Promise<Lookup> {
  const { endDate } = getTournamentWeekendWindow(date);
  const deadline = AbortSignal.timeout(120_000);
  let rows: unknown[];
  try {
    rows = listingRows(await readPage(url, deadline));
  } catch (error) {
    return {
      listings: [],
      checked: 0,
      warning:
        error instanceof PageTooLarge
          ? 'The results page exceeds the 4 MB limit. You can still enter IDs manually.'
          : 'Could not load tournament results. Retry or enter IDs manually.',
    };
  }

  // Check every distinct detail page for both days, even if its title differs
  // from the local name. Only the results page determines the weekend's scope.
  const events = new Map<string, ResultRow>();
  let partial = false;
  let earliest = '';
  let latest = '';
  for (const item of rows) {
    const parsed = resultDate.safeParse(item);
    if (!parsed.success) {
      partial = true;
      continue;
    }
    const day = parsed.data.date;
    if (!earliest || day < earliest) earliest = day;
    if (day > latest) latest = day;
    if (day !== date && day !== endDate) continue;
    const row = result.safeParse(item);
    if (row.success) events.set(row.data.href, row.data);
    else partial = true;
  }

  const queue = events.values();
  const byId = new Map<string, WeekendListing>();
  const conflicts = new Set<string>();
  let checked = 0;
  let missingLinks = 0;
  async function worker() {
    for (const row of queue) {
      if (deadline.aborted) {
        partial = true;
        return;
      }
      const detailUrl = new URL(row.href, url);
      const cached = detailsCache.get(detailUrl.href);
      try {
        let details = cached && cached.until > Date.now() ? cached.details : null;
        if (!details) {
          details = eventLocation(await readPage(detailUrl, deadline));
          if (details) {
            if (detailsCache.size >= 256) detailsCache.delete(detailsCache.keys().next().value!);
            detailsCache.set(detailUrl.href, { details, until: Date.now() + 600_000 });
          }
        }
        checked++;
        if (!details) {
          missingLinks++;
          continue;
        }
        // Two different event pages claiming the same ID cannot be resolved
        // safely by whichever worker happens to finish first.
        if (byId.has(details.meleeId)) conflicts.add(details.meleeId);
        byId.set(details.meleeId, {
          ...details,
          date: row.date,
          name: row.nom,
          country: row.pays.nom,
          level: row.niveau.nom,
        });
      } catch {
        partial = true;
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  for (const id of conflicts) byId.delete(id);
  const warnings: string[] = [];
  if (partial) warnings.push('Some results could not be checked. Retry or enter IDs manually.');
  if (missingLinks)
    warnings.push(
      `${missingLinks} ${missingLinks === 1 ? 'result' : 'results'} without a Melee link.`,
    );
  if (conflicts.size)
    warnings.push('Multiple events listed the same Melee ID. Conflicting IDs were excluded.');
  if (!partial && !events.size) {
    warnings.push('No results for this weekend on the results page.');
    if (earliest > endDate) warnings.push(`The earliest listed date is ${earliest}.`);
    if (latest && latest < date) warnings.push(`The latest listed date is ${latest}.`);
  }
  return {
    checked,
    listings: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)),
    warning: warnings.join(' ') || null,
  };
}

// Slow weekends span several HTTP requests. Share the public scan while it
// runs, then drop it when delivered so Reload reads the results page again.
const scans = new Map<string, Promise<Lookup>>();
export async function getWeekendListings(date: string, waitMs = 5000): Promise<Lookup | undefined> {
  const value = process.env.TOURNAMENT_RESULTS_URL?.trim();
  const url = value && URL.canParse(value) ? new URL(value) : null;
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname === '/'
  ) {
    return {
      listings: [],
      checked: 0,
      warning:
        'Set TOURNAMENT_RESULTS_URL on the server to enable lookup. You can still enter IDs manually.',
    };
  }
  const key = JSON.stringify([url.href, date]);
  let scan = scans.get(key);
  if (!scan) {
    scan = loadListings(url, date);
    scans.set(key, scan);
    // Expire unclaimed results when an admin closes the dialog mid-scan.
    setTimeout(() => {
      if (scans.get(key) === scan) scans.delete(key);
    }, 150_000).unref();
  }
  try {
    const lookup = await Promise.race([scan, Bun.sleep(waitMs).then(() => undefined)]);
    if (lookup && scans.get(key) === scan) scans.delete(key);
    return lookup;
  } catch (error) {
    if (scans.get(key) === scan) scans.delete(key);
    throw error;
  }
}
