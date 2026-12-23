import { recordingSchema } from '../../shared/karabast/recording.ts';
import { observer, type Observation } from '../src/capture.ts';
import { advanceRecording, observationSchema, type Draft } from '../src/session.ts';
import { gamePackets } from './game.ts';

export function sampleRecording() {
  const events: Observation[] = [];
  observer(e => events.push(e))(
    gamePackets(crypto.randomUUID(), crypto.randomUUID(), 2).join('\x1e'),
  );
  let draft: Draft | undefined;
  for (const [i, event] of events.entries())
    draft = advanceRecording(
      draft,
      observationSchema.parse(event),
      new Date(Date.now() - 10000 + i * 1000).toISOString(),
    );
  // Match the extension's JSON wire representation, including omitted fields.
  const game = recordingSchema.parse(JSON.parse(JSON.stringify(draft)));
  if (game.version !== 2) throw Error('Expected a v2 game');
  return game;
}
