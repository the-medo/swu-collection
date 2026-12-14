import { parseArgs } from 'node:util';
import * as Sentry from '@sentry/bun';
import { z } from 'zod';
import { db } from '../db';
import { privateArchive } from '../lib/karabast-recordings/archive.ts';
import {
  maintainRecordings,
  rebuildOne,
  recordingReport,
} from '../lib/karabast-recordings/maintenance.ts';
import { SentryCron } from './cron-sentry/sentry-cron.ts';
import { CRON_SENTRY_MONITOR_SLUGS } from './cron-sentry/sentry-init.ts';

const cron = new SentryCron(CRON_SENTRY_MONITOR_SLUGS.KARABAST_RECORDINGS);
cron.started();
try {
  const { values } = parseArgs({
    options: {
      limit: { type: 'string', default: '50' },
      report: { type: 'boolean' },
      rebuild: { type: 'string' },
    },
  });
  const mode = z
    .enum(['postgres', 'cleanup', 'r2'])
    .parse(process.env.KARABAST_REPLAY_STORAGE ?? 'postgres');
  if (values.report) console.log(await recordingReport());
  else if (values.rebuild) {
    if (!(await rebuildOne(z.uuid().parse(values.rebuild), undefined, true)))
      throw Error('Unavailable recording');
    console.log('Recalculated one recording.');
  } else {
    const limit = z.coerce.number().int().min(1).max(500).parse(values.limit);
    const summary = await maintainRecordings(
      limit,
      mode === 'postgres' ? undefined : privateArchive(),
      mode === 'r2',
    );
    console.log(summary);
    if (summary.failed) throw Error('Some recordings need retry');
  }
  cron.finished();
} catch {
  // SQL and storage errors can include private payloads or credentials.
  console.error(
    'Recording maintenance failed. Check the mode, database and archive configuration.',
  );
  cron.crashed(new Error('Karabast recording maintenance failed'));
  process.exitCode = 1;
} finally {
  await db.$client.end();
  await Sentry.flush(2000);
}
