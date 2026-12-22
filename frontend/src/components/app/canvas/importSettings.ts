import { z } from 'zod';
import type {
  CanvasSource,
  ImportGrouping,
  ImportOptions,
} from '../../../../../shared/canvas/import.ts';

type Kind = CanvasSource['kind'];
export type ImportSettings = ImportOptions & { group: ImportGrouping };
const key = (kind: Kind) => 'swubase:canvas:import:v1:' + kind;

export function readOptions(kind: Kind): ImportSettings {
  const schema = z.object({
    group: z
      .enum(['none', 'type', 'cost', 'aspect', 'rarity'])
      .catch(kind === 'pool' ? 'aspect' : 'none'),
    sort: z
      .enum(['cost', 'name', 'type', 'aspect', kind === 'deck' ? 'amount' : 'number'])
      .catch('cost'),
    copies:
      kind === 'deck'
        ? z.enum(['counts', 'hidden', 'separate']).catch('counts')
        : z.literal('counts').catch('counts'),
    totals: z.boolean().catch(true),
  });
  try {
    return schema.parse(JSON.parse(localStorage.getItem(key(kind)) ?? '{}'));
  } catch {
    return schema.parse({});
  }
}

// Only remember appearance, never which optional boards to include.
export function rememberOptions(kind: Kind, settings: ImportSettings) {
  try {
    localStorage.setItem(key(kind), JSON.stringify(settings));
  } catch {
    // Creating a canvas works even with storage disabled.
  }
}
