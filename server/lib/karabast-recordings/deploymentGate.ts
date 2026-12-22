import type { Sql } from 'postgres';

// The only state shared across a rolling replacement. Keep this module safe
// to import before migrations, independently of the server and its ORM.
export const channel = 'companion_maintenance';
const key = 'companionMaintenanceDeadline';
export const countdownMs = 180_000;
const maxAgeMs = 600_000;

export function maintenanceWindow(deadline: number, now: number) {
  const expiresAt = deadline - countdownMs + maxAgeMs;
  if (
    !Number.isSafeInteger(deadline) ||
    deadline <= 0 ||
    deadline > now + countdownMs + 5000 ||
    expiresAt <= now
  )
    return;
  return { deadline, expiresAt, paused: now >= deadline };
}

export async function readDeadline(sql: Sql) {
  const [row] = await sql`select value from application_configuration where key = ${key}`;
  return Number(row?.value ?? 0);
}

export async function announce(sql: Sql) {
  // Coolify may invoke the hook twice. Even concurrent hooks share the first
  // deadline, including during a slow build that outlasts the countdown.
  const now = Date.now();
  const proposed = now + countdownMs;
  return sql.begin(async tx => {
    const [row] = await tx`
    insert into application_configuration (key, value) values (${key}, ${String(proposed)})
    on conflict (key) do update set value = case
      when (case when application_configuration.value ~ '^[0-9]{13}$'
        then application_configuration.value::bigint end)
        between ${now + countdownMs - maxAgeMs + 1} and ${proposed + 5000}
      then application_configuration.value else excluded.value end
    returning value, pg_notify(${channel}, 'start')`;
    const marker = process.env.SWUBASE_COMPANION_MARKER;
    if (marker) await Bun.write(marker, String(row!.value));
    return Number(row!.value);
  });
}

// The announcing container can be restarted during the build. Its writable
// layer survives a restart and is never copied into the replacement image.
export async function replacementDeadline(sql: Sql) {
  const deadline = await readDeadline(sql);
  const marker = process.env.SWUBASE_COMPANION_MARKER;
  if (deadline && marker) {
    const file = Bun.file(marker);
    if ((await file.exists()) && Number(await file.text()) === deadline) return 0;
  }
  return deadline;
}

export async function cancel(sql: Sql, deadline: number) {
  // A stale dashboard must never cancel a later release.
  await sql`delete from application_configuration where key = ${key} and value = ${String(deadline)}
    returning pg_notify(${channel}, 'cancel')`;
}

export async function consumeElapsed(sql: Sql) {
  // Only the replacement clears an elapsed gate, after normal startup. Don't
  // broadcast a cancellation to the retiring API while it still has sockets.
  const deadline = await replacementDeadline(sql);
  if (deadline && deadline <= Date.now())
    await sql`delete from application_configuration where key = ${key} and value = ${String(deadline)}`;
}

export async function waitForDeadline(
  read: () => Promise<number>,
  sleep: (ms: number) => Promise<void> = ms => Bun.sleep(ms),
  now = Date.now,
) {
  const stop = now() + countdownMs + 5000;
  for (;;) {
    const deadline = await read();
    const current = now();
    const gate = maintenanceWindow(deadline, current);
    if (!gate || gate.paused) return;
    if (current >= stop) throw new Error('Companion maintenance deadline kept moving.');
    // Recheck for cancellation without holding a lock or transaction.
    await sleep(Math.min(1000, deadline - current));
  }
}
