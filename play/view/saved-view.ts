import { gameViewSchema } from './parse.ts';
import { PROTOCOL_VERSION } from './version.ts';

/** Saved reports can omit the later presentation fields, Purge pile and
 * event marker. Only independent snapshots get this fully validated upgrade. */
export function parseSavedView(raw: unknown) {
  const upgraded =
    raw &&
    typeof raw === 'object' &&
    'protocolVersion' in raw &&
    typeof raw.protocolVersion === 'number' &&
    [36, 37, 38, 39, 40, 41].includes(raw.protocolVersion)
      ? { ...raw, protocolVersion: PROTOCOL_VERSION }
      : raw;
  return gameViewSchema.safeParse(upgraded);
}
