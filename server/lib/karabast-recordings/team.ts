import type {
  Activity,
  Invitation,
  Member,
  TeamInfo,
  TeamSync,
  TeamView,
  Teammate,
} from '../../../shared/karabast/team.ts';

type Peer = { user: string; client: string };
type Presence = Peer & {
  activity: Activity;
  expires: number;
  focusedAt: number;
  spectator?: { key: string; lobbyId: string };
};
type Request = {
  id: string;
  host: Peer;
  guest: Peer;
  status: Invitation['status'];
  bestOf: 1 | 3;
  format: string;
  lobbyId?: string;
  expires: number;
};
const terminal = (r: Request) => ['joined', 'declined', 'expired', 'cancelled'].includes(r.status);
const same = (a: Peer, b: Peer) => a.user === b.user && a.client === b.client;
const seconds = 1000;

// These are short-lived leases for the single API process, never game history.
// Each request receives a fresh authorized roster. No names or photos are retained.
class Room {
  presence = new Map<string, Presence>();
  invites = new Map<string, Request>();
  cooldown = new Map<string, number>();

  prune(now: number) {
    for (const [key, p] of this.presence) if (p.expires <= now) this.presence.delete(key);
    for (const [key, t] of this.cooldown) if (t <= now) this.cooldown.delete(key);
    for (const [id, r] of this.invites) {
      if (terminal(r)) {
        if (r.expires <= now) this.invites.delete(id);
      } else if (r.expires <= now || !this.connected(r.host) || !this.connected(r.guest)) {
        this.finish(r, 'expired', now);
      }
    }
  }
  finish(r: Request, status: 'expired' | 'joined' | 'declined' | 'cancelled', now: number) {
    r.status = status;
    delete r.lobbyId;
    r.expires = now + 12 * seconds;
  }
  connected(p: Peer) {
    const live = this.presence.get(p.client);
    return live && same(live, p);
  }
  // Prefer a running game, then the most recently focused eligible tab.
  // Never send tab priority or focus information to teammates.
  current(user: string) {
    const rank = { playing: 3, available: 2, busy: 1, offline: 0 };
    let best: Presence | undefined;
    for (const p of this.presence.values()) {
      if (p.user !== user) continue;
      if (
        !best ||
        (rank[p.activity.state] - rank[best.activity.state] ||
          p.focusedAt - best.focusedAt ||
          p.expires - best.expires) > 0
      )
        best = p;
    }
    return best;
  }
  busy(user: string) {
    return [...this.invites.values()].some(
      r => !terminal(r) && (r.host.user === user || r.guest.user === user),
    );
  }
  sync(team: TeamInfo, roster: Member[], user: string, input: TeamSync, now: number): TeamView {
    const { client, activity, command } = input;
    const peer = { user, client };
    const members = new Map(roster.map(m => [m.id, m]));
    const other = (id: string): Teammate => {
      const current = this.current(id);
      return {
        ...members.get(id)!,
        ...(current?.activity ?? { state: 'offline' as const }),
        spectateKey: current?.spectator?.key,
      };
    };
    const result: TeamView = { team, members: [] };
    const existing = this.presence.get(client);
    if (existing && existing.user !== user) return { ...result, error: 'Reconnect to your team.' };
    if (activity.state === 'offline') this.presence.delete(client);
    else {
      // A roster receives only an opaque reference. Replace it on lobby
      // changes or withdrawal so an old button cannot open a different game.
      const lobbyId = activity.state === 'playing' && input.spectateLobbyId;
      const spectator = lobbyId
        ? existing?.spectator?.lobbyId === lobbyId
          ? existing.spectator
          : { key: crypto.randomUUID(), lobbyId }
        : undefined;
      this.presence.set(client, {
        ...peer,
        activity,
        spectator,
        expires: now + 75 * seconds,
        focusedAt: input.focused ? now : (existing?.focusedAt ?? 0),
      });
    }
    for (const [key, p] of this.presence) if (!members.has(p.user)) this.presence.delete(key);
    this.prune(now);
    result.members = roster.filter(m => m.id !== user).map(m => other(m.id));
    if (command?.type === 'spectate') {
      // A teammate can watch while appearing offline. Membership has just
      // been checked for this request, including the target's presence.
      const offer = this.current(command.target)?.spectator;
      if (this.busy(user)) result.error = 'Finish your invitation before spectating.';
      else if (command.target !== user && members.has(command.target) && offer?.key === command.key)
        result.spectateLobbyId = offer.lobbyId;
      else result.error = 'This game is no longer available to spectate.';
      // A new invitation may have arrived between rendering and the click.
      // Keep it in the response even when spectating failed.
    }
    if (activity.state === 'offline') return result;
    if (command?.type === 'invite') {
      const guest = this.current(command.target);
      if (
        !guest ||
        !members.has(command.target) ||
        command.target === user ||
        activity.state !== 'available'
      ) {
        result.error = 'This player is unavailable.';
      } else if (this.busy(user) || this.busy(command.target)) {
        result.error = 'An invitation is already in progress.';
      } else if (this.cooldown.has(user)) {
        result.error = 'Please wait a few seconds before inviting again.';
      } else {
        this.cooldown.set(user, now + 10 * seconds);
        const id = crypto.randomUUID();
        this.invites.set(id, {
          id,
          host: peer,
          guest: { user: guest.user, client: guest.client },
          status: 'pending',
          bestOf: command.bestOf,
          format: command.format,
          expires: now + 90 * seconds,
        });
      }
    } else if (command && command.type !== 'spectate') {
      const r = this.invites.get(command.id);
      if (!r || terminal(r) || (!same(r.host, peer) && !same(r.guest, peer))) {
        result.error = 'This invitation is no longer available.';
      } else if (command.type === 'cancel' && (same(r.host, peer) || r.status !== 'pending')) {
        this.finish(r, 'cancelled', now);
      } else if (command.type === 'decline' && same(r.guest, peer) && r.status === 'pending') {
        this.finish(r, 'declined', now);
      } else if (command.type === 'accept' && same(r.guest, peer) && r.status === 'pending') {
        r.status = 'accepted';
        r.expires = now + 90 * 60 * seconds;
      } else if (
        command.type === 'open' &&
        same(r.host, peer) &&
        r.status === 'accepted' &&
        this.presence.get(r.host.client)?.activity.state === 'available' &&
        this.presence.get(r.guest.client)?.activity.state === 'available'
      ) {
        r.status = 'opening';
        r.expires = now + 90 * seconds;
      } else if (command.type === 'lobby' && same(r.host, peer) && r.status === 'opening') {
        r.lobbyId = command.lobbyId;
        r.status = 'ready';
        r.expires = now + 120 * seconds;
      } else if (
        command.type === 'joined' &&
        same(r.guest, peer) &&
        r.status === 'ready' &&
        r.lobbyId === command.lobbyId
      ) {
        this.finish(r, 'joined', now);
      } else result.error = 'This invitation has changed. Check its current status.';
    }
    for (const r of this.invites.values()) {
      const host = same(r.host, peer);
      if (!host && !same(r.guest, peer)) continue;
      const participant = host ? r.guest : r.host;
      const id = participant.user;
      if (!members.has(id)) continue;
      result.invitation = {
        id: r.id,
        // Bind the handoff to the actual recipient tab. Unrelated tabs
        // (including a spectator) must never take over or block a match.
        other: {
          ...members.get(id)!,
          ...(this.presence.get(participant.client)?.activity ?? { state: 'offline' as const }),
        },
        host,
        status: r.status,
        bestOf: r.bestOf,
        format: r.format,
        ...(!host && r.status === 'ready' && activity.state === 'available'
          ? { lobbyId: r.lobbyId }
          : {}),
      };
    }
    return result;
  }
}

export function teamRooms() {
  const rooms = new Map<string, Room>();
  function prune(now: number) {
    for (const [key, room] of rooms) {
      room.prune(now);
      if (!room.presence.size && !room.invites.size && !room.cooldown.size) rooms.delete(key);
    }
  }
  function sync(team: TeamInfo, roster: Member[], user: string, input: TeamSync, now = Date.now()) {
    if (team.id !== input.teamId || !roster.some(m => m.id === user)) return;
    const room = rooms.get(team.id) ?? new Room();
    room.prune(now);
    rooms.set(team.id, room);
    return room.sync(team, roster, user, input, now);
  }
  function online(teamId: string, except: string) {
    const peers = rooms.get(teamId)?.presence.values() ?? [];
    return new Set(
      [...peers].filter(p => p.expires > Date.now() && p.user !== except).map(p => p.user),
    ).size;
  }
  return { sync, prune, online };
}
