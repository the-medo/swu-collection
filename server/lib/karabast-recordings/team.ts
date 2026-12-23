import type {
  Activity,
  Invitation,
  Member,
  TeamInfo,
  TeamMaintenance,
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
    let changed = false;
    for (const [key, p] of this.presence)
      if (p.expires <= now) {
        this.presence.delete(key);
        changed = true;
      }
    for (const [key, t] of this.cooldown) if (t <= now) this.cooldown.delete(key);
    for (const [id, r] of this.invites) {
      if (terminal(r)) {
        if (r.expires <= now) {
          this.invites.delete(id);
          changed = true;
        }
      } else if (r.expires <= now || !this.connected(r.host) || !this.connected(r.guest)) {
        this.finish(r, 'expired', now);
        changed = true;
      }
    }
    return changed;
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
    const existing = this.presence.get(client);
    if (existing && existing.user !== user)
      return { team, members: [], error: 'Reconnect to your team.' };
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
    const response: Pick<TeamView, 'error' | 'spectateLobbyId'> = {};
    if (command?.type === 'spectate') {
      // A teammate can watch while appearing offline. Membership has just
      // been checked for this request, including the target's presence.
      const offer = this.current(command.target)?.spectator;
      if (this.busy(user)) response.error = 'Finish your invitation before spectating.';
      else if (command.target !== user && members.has(command.target) && offer?.key === command.key)
        response.spectateLobbyId = offer.lobbyId;
      else response.error = 'This game is no longer available to spectate.';
      // A new invitation may have arrived between rendering and the click.
      // Keep it in the response even when spectating failed.
    }
    if (activity.state === 'offline') return { ...this.view(team, roster, peer), ...response };
    if (command?.type === 'invite') {
      const guest = this.current(command.target);
      if (
        !guest ||
        !members.has(command.target) ||
        command.target === user ||
        activity.state !== 'available'
      ) {
        response.error = 'This player is unavailable.';
      } else if (this.busy(user) || this.busy(command.target)) {
        response.error = 'An invitation is already in progress.';
      } else if (this.cooldown.has(user)) {
        response.error = 'Please wait a few seconds before inviting again.';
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
        response.error = 'This invitation is no longer available.';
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
      } else response.error = 'This invitation has changed. Check its current status.';
    }
    return { ...this.view(team, roster, peer), ...response };
  }

  // A push is a read. Never refresh the recipient's lease, change focus,
  // repeat a command or include a spectator lookup response in this projection.
  view(team: TeamInfo, roster: Member[], peer: Peer): TeamView {
    const { user, client } = peer;
    const other = (member: Member): Teammate => {
      const id = member.id;
      const current = this.current(id);
      return {
        ...member,
        ...(current?.activity ?? { state: 'offline' as const }),
        spectateKey: current?.spectator?.key,
      };
    };
    const result: TeamView = { team, members: [] };
    result.members = roster.filter(m => m.id !== user).map(other);
    const mine = this.presence.get(client);
    if (!mine || !same(mine, peer)) return result;
    const activity = mine.activity;
    for (const r of this.invites.values()) {
      const host = same(r.host, peer);
      if (!host && !same(r.guest, peer)) continue;
      const participant = host ? r.guest : r.host;
      const id = participant.user;
      const member = roster.find(m => m.id === id);
      if (!member) continue;
      result.invitation = {
        id: r.id,
        // Bind the handoff to the actual recipient tab. Unrelated tabs
        // (including a spectator) must never take over or block a match.
        other: {
          ...member,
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
  let maintenance: TeamMaintenance | undefined;
  function setMaintenance(next: TeamMaintenance | undefined, now = Date.now()) {
    maintenance = next;
    if (!next?.paused) return;
    for (const room of rooms.values()) {
      for (const request of room.invites.values())
        if (!terminal(request)) room.finish(request, 'cancelled', now);
    }
  }
  function stats(now = Date.now()) {
    const users = new Set<string>(),
      playing = new Set<string>();
    let tabs = 0;
    const waiting = { pending: 0, accepted: 0, opening: 0, ready: 0 };
    for (const room of rooms.values()) {
      for (const p of room.presence.values()) {
        if (p.expires <= now) continue;
        users.add(p.user);
        tabs++;
        if (p.activity.state === 'playing') playing.add(p.user);
      }
      for (const r of room.invites.values()) {
        const s = r.status;
        if (
          r.expires > now &&
          (s === 'pending' || s === 'accepted' || s === 'opening' || s === 'ready')
        )
          waiting[s]++;
      }
    }
    return { online: users.size, playing: playing.size, tabs, waiting };
  }
  function project(view: TeamView) {
    if (maintenance) {
      view.maintenance = maintenance;
      for (const member of view.members) delete member.spectateKey;
    }
    return view;
  }
  const rooms = new Map<string, Room>();
  function prune(now: number) {
    const changed: string[] = [];
    for (const [key, room] of rooms) {
      if (room.prune(now)) changed.push(key);
      if (!room.presence.size && !room.invites.size && !room.cooldown.size) rooms.delete(key);
    }
    return changed;
  }
  function sync(team: TeamInfo, roster: Member[], user: string, input: TeamSync, now = Date.now()) {
    if (team.id !== input.teamId || !roster.some(m => m.id === user)) return;
    const room = rooms.get(team.id) ?? new Room();
    room.prune(now);
    rooms.set(team.id, room);
    const blocked =
      maintenance &&
      input.command &&
      (maintenance.paused || input.command.type === 'invite' || input.command.type === 'spectate');
    const result = room.sync(
      team,
      roster,
      user,
      blocked ? { ...input, command: undefined } : input,
      now,
    );
    if (blocked) result.error = 'Team matchmaking is paused for maintenance.';
    return project(result);
  }
  function online(teamId: string, except: string) {
    const peers = rooms.get(teamId)?.presence.values() ?? [];
    return new Set(
      [...peers].filter(p => p.expires > Date.now() && p.user !== except).map(p => p.user),
    ).size;
  }
  function view(team: TeamInfo, roster: Member[], user: string, client: string) {
    if (!roster.some(m => m.id === user)) return;
    return project((rooms.get(team.id) ?? new Room()).view(team, roster, { user, client }));
  }
  function touch(teamId: string, user: string, client: string, now = Date.now()) {
    const presence = rooms.get(teamId)?.presence.get(client);
    if (!presence || presence.user !== user || presence.expires <= now) return false;
    presence.expires = now + 75 * seconds;
    return true;
  }
  function leave(teamId: string, user: string, client: string, now = Date.now()) {
    const room = rooms.get(teamId);
    if (!room || room.presence.get(client)?.user !== user) return false;
    room.presence.delete(client);
    room.prune(now);
    return true;
  }
  return { sync, prune, online, view, touch, leave, stats, setMaintenance };
}
