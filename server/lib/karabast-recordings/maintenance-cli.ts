import postgres from 'postgres';
import { announce, replacementDeadline, waitForDeadline } from './deploymentGate.ts';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
const sql = postgres(process.env.DATABASE_URL, {
  max: 1,
  connect_timeout: 5,
  connection: { statement_timeout: 5000 },
});
try {
  if (process.argv[2] === 'start') {
    const deadline = await announce(sql);
    console.log('Companion maintenance scheduled for', new Date(deadline).toISOString());
  } else if (process.argv[2] === 'wait') {
    // A brand new database has no configuration table until the first startup.
    const [row] = await sql`select to_regclass('application_configuration') as name`;
    if (row?.name) await waitForDeadline(() => replacementDeadline(sql));
  } else throw new Error('Expected start or wait.');
} finally {
  await sql.end({ timeout: 1 });
}
