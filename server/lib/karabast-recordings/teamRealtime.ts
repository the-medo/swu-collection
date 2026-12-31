import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import type { WSContext } from 'hono/ws';
import {
  teamSocketMessage,
  type Member,
  type TeamSocketEvent,
  type TeamSync,
  type TeamView,
} from '../../../shared/karabast/team.ts';
import { db } from '../../db';
import { session, user } from '../../db/schema/auth-schema.ts';
import { team } from '../../db/schema/team.ts';
import { teamMember } from '../../db/schema/team_member.ts';
import { createIntegrationRateLimiter } from '../integration-apps/rateLimit.ts';
import {
  announce,
  cancel,
  channel,
  consumeElapsed,
  maintenanceWindow,
  readDeadline,
} from './deploymentGate.ts';
import { teamRooms } from './team.ts';

type Scope = { owner: string; sessionId: string; teamId: string; client: string; origin: string };
type Peer = Scope & {
  ws: WSContext;
  seen: number;
  previous?: ReturnType<typeof Bun.hash>;
  online: boolean;
};
const tickets = new Map<string, Scope & { expires: number }>();
const subscribers = new Map<string, Set<Peer>>();
const rooms = teamRooms();
export const limitTeam = createIntegrationRateLimiter();
export const onlineCount = rooms.online;

let deadline = 0;
let state: ReturnType<typeof maintenanceWindow>;
let boundary: ReturnType<typeof setTimeout> | undefined;
function updatePhase() {
  const now = Date.now();
  const next = maintenanceWindow(deadline, now);
  if (next?.deadline === state?.deadline && next?.paused === state?.paused) return;
  state = next;
  clearTimeout(boundary);
  rooms.setMaintenance(state, now);
  if (state) {
    const until = state.paused ? state.expiresAt : state.deadline;
    const advance = () => {
      // Runtime timers can fire slightly early.
      if (Date.now() < until) boundary = setTimeout(advance, until - Date.now());
      else updatePhase();
    };
    boundary = setTimeout(advance, until - now);
  }
  for (const id of subscribers.keys()) refresh(id);
}

let reload = Promise.resolve();
let retry: ReturnType<typeof setTimeout> | undefined;
function reconcile() {
  const task = reload.then(async () => {
    deadline = await readDeadline(db.$client);
    updatePhase();
  });
  reload = task.catch(() => {
    console.error('Could not refresh Companion maintenance.');
    clearTimeout(retry);
    retry = setTimeout(reconcile, 2000);
  });
  return task;
}

export async function startCompanionMaintenance() {
  await consumeElapsed(db.$client);
  // NOTIFY is only a wake-up. Re-read the authoritative value on reconnect too.
  await db.$client.listen(channel, reconcile, reconcile);
  await reload;
}

export function teamMaintenance() {
  updatePhase();
  return state && { ...state, serverNow: Date.now() };
}
// Attach the clock only after comparing snapshots. The timestamp must never
// cause an otherwise unchanged roster to generate a push.
function withClock(view: TeamView) {
  if (view.maintenance) view.maintenance = { ...view.maintenance, serverNow: Date.now() };
  return view;
}
export function companionStatus() {
  return { now: Date.now(), maintenance: teamMaintenance() ?? null, ...rooms.stats() };
}

export async function changeMaintenance(
  action: { type: 'start' } | { type: 'cancel'; deadline: number },
) {
  if (action.type === 'start') await announce(db.$client);
  else await cancel(db.$client, action.deadline);
  await reconcile();
  return companionStatus();
}

// Firefox assigns a UUID per profile. Keep the ticket bound to the exact
// extension origin that made the authenticated, account-pinned POST.
export function extensionOrigin(origin?: string): origin is string {
  return (
    !!origin &&
    (/^chrome-extension:\/\/[a-p]{32}$/.test(origin) ||
      /^moz-extension:\/\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(origin))
  );
}
export function issueTeamTicket(scope: Scope) {
  const ticket = crypto.randomUUID();
  tickets.set(ticket, { ...scope, expires: Date.now() + 15000 });
  return ticket;
}

// One query for the whole team, including live authorization of all recipients.
// Never select the session token or return session information to clients.
async function snapshot(teamId: string, peers: Peer[]) {
  const ids = [...new Set(peers.map(p => p.sessionId))];
  const rows = await db
    .select({
      teamName: team.name,
      id: user.id,
      name: user.displayName,
      image: user.image,
      sessionId: session.id,
    })
    .from(teamMember)
    .innerJoin(team, eq(teamMember.teamId, team.id))
    .innerJoin(user, eq(user.id, teamMember.userId))
    .leftJoin(
      session,
      and(
        eq(session.userId, user.id),
        inArray(session.id, ids),
        gt(session.expiresAt, sql`clock_timestamp()`),
        sql`${user.banned} is distinct from true`,
      ),
    )
    .where(eq(teamMember.teamId, teamId))
    .orderBy(user.displayName, user.id);
  const roster = new Map<string, Member>();
  const authorized = new Map<string, string>();
  for (const row of rows) {
    roster.set(row.id, { id: row.id, name: row.name || 'Player', image: row.image });
    if (row.sessionId) authorized.set(row.sessionId, row.id);
  }
  return {
    team: { id: teamId, name: rows[0]?.teamName ?? '' },
    members: [...roster.values()],
    authorized,
  };
}

// The website can read shared presence without joining a lobby, renewing a
// lease, or receiving the extension's match details and invitation capabilities.
export async function companionRoster(teamId: string, owner: string) {
  const { team, members } = await snapshot(teamId, []);
  const view = rooms.view(team, members, owner, '');
  return view?.members.map(({ id, name, image, state }) => ({ id, name, image, state }));
}

function active(peer: Peer) {
  return subscribers.get(peer.teamId)?.has(peer);
}
function remove(peer: Peer, leave: boolean) {
  const peers = subscribers.get(peer.teamId);
  if (!peers?.delete(peer)) return;
  if (!peers.size) subscribers.delete(peer.teamId);
  if (leave && rooms.leave(peer.teamId, peer.owner, peer.client)) refresh(peer.teamId);
}
function close(peer: Peer, code: number, leave = false) {
  remove(peer, leave);
  peer.ws.close(code);
}
function send(peer: Peer, event: TeamSocketEvent) {
  try {
    const raw = peer.ws.raw as { getBufferedAmount?: () => number };
    if (peer.ws.readyState !== 1 || (raw.getBufferedAmount?.() ?? 0) > 256 * 1024)
      return close(peer, 1013);
    peer.ws.send(JSON.stringify(event));
  } catch {
    close(peer, 1011);
  }
}

// Snapshots are applied in database order per team. A fallback HTTP write
// must wake the very same listeners as a socket write.
const pending = new Map<string, Promise<void>>();
export function syncTeam(teamId: string, action?: { owner: string; input: TeamSync; peer?: Peer }) {
  const task = (pending.get(teamId) ?? Promise.resolve()).then(
    async (): Promise<TeamView | undefined> => {
      const peers = [...(subscribers.get(teamId) ?? [])];
      if (!action && !peers.length) return;
      const { team, members, authorized } = await snapshot(teamId, peers);
      for (const peer of peers) {
        if (!active(peer)) continue;
        // An HTTPS takeover can arrive before a broken socket's close frame.
        // Retire that socket without expiring the renewed tab or its invitation.
        if (
          action &&
          !action.peer &&
          action.owner === peer.owner &&
          action.input.client === peer.client
        )
          close(peer, 4409);
        else if (authorized.get(peer.sessionId) !== peer.owner) close(peer, 4403, true);
      }
      if (action?.peer && !active(action.peer)) return;
      // Also enforce the exact boundary if a timer is delayed by a busy loop.
      updatePhase();
      const result = action && rooms.sync(team, members, action.owner, action.input);
      if (result) withClock(result);
      for (const peer of peers) {
        if (!active(peer)) continue;
        const view = rooms.view(team, members, peer.owner, peer.client);
        if (!view) continue;
        // Only retain a fingerprint of the last view between broadcasts.
        const value = Bun.hash(JSON.stringify(view));
        if (peer === action?.peer && result) {
          peer.online = action.input.activity.state !== 'offline';
          send(peer, { v: 1, type: 'team.reply', data: result });
        } else if (peer.previous !== undefined && peer.previous !== value) {
          send(peer, { v: 1, type: 'team.changed', data: withClock(view) });
        } else if (peer.previous === undefined) continue;
        peer.previous = value;
      }
      return result;
    },
  );
  const tail = task.then(
    () => {},
    () => {},
  );
  pending.set(teamId, tail);
  void tail.then(() => {
    if (pending.get(teamId) === tail) pending.delete(teamId);
  });
  return task;
}
function refresh(teamId: string) {
  if (subscribers.has(teamId))
    void syncTeam(teamId).catch(() => {
      for (const peer of subscribers.get(teamId) ?? []) close(peer, 1013);
    });
}

// One refresh per active team, regardless of tab count. This also discovers
// session revocations and membership changes during a quiet game.
let nextCheck = 0;
setInterval(() => {
  const now = Date.now();
  for (const [id, ticket] of tickets) if (ticket.expires <= now) tickets.delete(id);
  const changed = new Set(rooms.prune(now));
  for (const [id, peers] of subscribers) {
    for (const peer of peers) if (now - peer.seen > 50000) close(peer, 4408);
    if (now >= nextCheck) changed.add(id);
  }
  if (now >= nextCheck) nextCheck = now + 20000;
  for (const id of changed) refresh(id);
}, 2000).unref();

export function teamConnection(origin: string) {
  let peer: Peer | undefined;
  let timeout: ReturnType<typeof setTimeout>;
  let busy = false;
  return {
    onOpen(_event: Event, ws: WSContext) {
      timeout = setTimeout(() => ws.close(4410), 5000);
    },
    async onMessage(event: MessageEvent, ws: WSContext) {
      if (busy || typeof event.data !== 'string' || event.data.length > 3072) return ws.close(4400);
      let raw: unknown;
      try {
        raw = JSON.parse(event.data);
      } catch {
        return ws.close(4400);
      }
      const parsed = teamSocketMessage.safeParse(raw);
      if (!parsed.success) return ws.close(4400);
      const message = parsed.data;
      if (!peer) {
        if (message.type !== 'team.connect') return ws.close(4401);
        const scope = tickets.get(message.ticket);
        // A deployment can discard a freshly issued ticket. Retry admission
        // through the authenticated route, never reuse that ticket.
        if (!scope || scope.expires <= Date.now()) return ws.close(4410);
        if (scope.origin !== origin) return ws.close(4403);
        tickets.delete(message.ticket);
        clearTimeout(timeout);
        const peers = subscribers.get(scope.teamId) ?? new Set<Peer>();
        for (const other of peers)
          if (other.client === scope.client && other.owner === scope.owner) close(other, 4409);
        peer = { ...scope, ws, seen: Date.now(), online: false };
        peers.add(peer);
        subscribers.set(scope.teamId, peers);
        send(peer, { v: 1, type: 'team.connected' });
        return;
      }
      if (!active(peer)) return;
      try {
        limitTeam(peer.owner);
      } catch {
        return close(peer, 4429);
      }
      peer.seen = Date.now();
      if (message.type === 'team.ping') {
        if (peer.online && !rooms.touch(peer.teamId, peer.owner, peer.client))
          return close(peer, 1013);
        return send(peer, { v: 1, type: 'team.pong' });
      }
      if (
        message.type !== 'team.sync' ||
        message.input.teamId !== peer.teamId ||
        message.input.client !== peer.client
      )
        return close(peer, 4403);
      busy = true;
      try {
        await syncTeam(peer.teamId, { owner: peer.owner, input: message.input, peer });
      } catch {
        close(peer, 1013);
      } finally {
        busy = false;
      }
    },
    onClose(event: CloseEvent) {
      clearTimeout(timeout);
      // A broken connection can resume the same tab lease over HTTPS.
      if (peer) remove(peer, event.code === 1000);
    },
    onError() {
      clearTimeout(timeout);
      if (peer) close(peer, 1011);
    },
  };
}
