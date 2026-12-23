import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { createCardProcessor } from './lib/processCard.ts';
import { processArguments } from './lib/processArguments.ts';
import { fetchWithRetry, ImportPausedError, type OfficialRequest } from './lib/fetchWithRetry.ts';
import { listCards, resolveSets } from './lib/officialApi.ts';
import { cardName } from './lib/mapOfficialCard.ts';
import { transformToId } from './lib/transformToId.ts';
import type { CardList } from './types.ts';

function positiveInteger(value: string, name: string) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error(`Invalid --${name}=${value}`);
  return number;
}

export async function runImport(
  params: Record<string, string>,
  catalog: CardList,
  output = './lib/swu-resources/output',
  request: OfficialRequest = fetchWithRetry,
) {
  const expansions = params.expansions?.split(',').map(s => s.trim());
  if (!expansions?.length || expansions.some(e => !e))
    throw new Error('Specify --expansions=... before importing.');
  const start = positiveInteger(params.start ?? '1', 'start');
  const limit = params.limit ? positiveInteger(params.limit, 'limit') : undefined;
  if (params.skipExisting && !['true', 'false'].includes(params.skipExisting)) {
    throw new Error('Use --skipExisting=true or --skipExisting=false');
  }
  const template =
    params.url ?? (params.urlfile ? (await readFile(params.urlfile, 'utf8')).trim() : undefined);
  const setIds = await resolveSets(expansions, request);
  const cards = await listCards(setIds, request, {
    template,
    maxCards: limit ? start - 1 + limit : undefined,
  });
  if (start > cards.size) throw new Error(`Start ${start} exceeds ${cards.size} cards`);
  const processCard = createCardProcessor(catalog, output, request);
  const failureLog = join(output, 'logs', 'failed-cards.json');
  // A bounded trial or a different expansion must not clear unrelated failed cards.
  type Failure = { cardId: string; cardName: string; swuId: string; error: string };
  const log = Bun.file(failureLog);
  const prior: Failure[] = (await log.exists()) ? await log.json() : [];
  const failures = new Map(prior.map(f => [f.cardId, f]));
  let failedThisRun = 0;
  let index = 0;
  for (const rows of cards.values()) {
    if (++index < start) continue;
    const row = rows[0];
    const name = cardName(row.card);
    console.log(`[${index}/${cards.size}] ${name}`);
    const cardId = transformToId(name);
    try {
      await processCard(rows, params.skipExisting !== 'false' && !failures.has(cardId));
      failures.delete(cardId);
    } catch (error) {
      console.error(`Failed to stage ${name}`, error);
      failedThisRun++;
      failures.set(cardId, {
        cardId,
        cardName: name,
        swuId: row.id,
        error: String(error),
      });
      if (error instanceof ImportPausedError) break;
    }
  }
  if (failures.size) {
    await mkdir(join(output, 'logs'), { recursive: true });
    await writeFile(failureLog, JSON.stringify([...failures.values()], null, 2));
    if (failedThisRun) throw new Error(`${failedThisRun} card(s) failed. See ${failureLog}`);
    console.warn(`${failures.size} earlier failures remain in ${failureLog}`);
  } else {
    await rm(failureLog, { force: true });
  }
  console.log('Finished staging cards.');
}

if (import.meta.main) {
  const params = processArguments();
  if (params.help || params.h || process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(`Usage: bun lib/swu-resources/raw-data-parser.ts --expansions=ash,ic27 [options]

  --expansions=<sets>         Set codes, legacy numbers or official set IDs
  --start=<number>            First logical card to process (one-based)
  --limit=<number>            Stop after this many logical cards, including skipped cards
  --skipExisting=true|false   Skip completed staged JSON (default true)
  --url=<url>                 Custom list URL with {expansionId} and {page}
  --urlfile=<path>            Read that URL template from a file

Requests run sequentially with a minimum two-second gap, including image downloads.`);
  } else {
    try {
      const catalog = await Bun.file(
        new URL('../../server/db/json/card-list.json', import.meta.url),
      ).json();
      await runImport(params, catalog);
    } catch (error) {
      console.error(error);
      process.exitCode = 1;
    }
  }
}
