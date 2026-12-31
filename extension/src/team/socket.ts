import type {
  TeamMaintenance,
  TeamSync,
  TeamView,
  TeamSocketMessage,
  TeamSocketEvent,
} from '../../../shared/karabast/team.ts';

declare const SWUBASE_ORIGIN: string;
declare const SWUBASE_FIREFOX: boolean;
type Scope = { owner: string; teamId: string; client: string };
type Reply = { view?: TeamView; error?: number; live?: boolean };
const channels = new Map<number, Channel>();
const retries = new Map<number, { at: number; delay: number }>();

// Express deadlines in the local clock used by the tab and popup, even if
// the browser clock is minutes ahead of or behind the API.
export function localWindow(value: TeamMaintenance, now = Date.now()): TeamMaintenance {
  const offset = now - (value.serverNow ?? now);
  return {
    deadline: value.deadline + offset,
    expiresAt: value.expiresAt + offset,
    paused: value.paused,
  };
}
function backoff(tab: number) {
  const delay = Math.min(60000, (retries.get(tab)?.delay ?? 1000) * 2);
  retries.set(tab, { at: Date.now() + delay, delay });
}

// The original session can still be valid after a profile switches accounts
// or clears cookies. Share one cookie check across the worker's active tabs.
let accountCheck: { at: number; result: Promise<string | null> } | undefined;
function browserAccount() {
  if (!accountCheck || Date.now() - accountCheck.at >= 15000) {
    const result = fetch(SWUBASE_ORIGIN + '/api/karabast-recordings/account', {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    }).then(async response => {
      if (response.status === 401 || response.status === 403) return null;
      if (!response.ok) throw Error();
      return (await response.json()).data.id as string;
    });
    accountCheck = { at: Date.now(), result };
    void result.catch(() => {
      if (accountCheck?.result === result) accountCheck = undefined;
    });
  }
  return accountCheck.result;
}

export function stopTeamSocket(tab: number) {
  retries.delete(tab);
  channels.get(tab)?.stop(1000);
}

// Worker-owned sockets survive Karabast page loads. The tab lease and invitation
// remain in storage.session so a suspended worker can negotiate a fresh socket.
class Channel {
  private socket: WebSocket;
  private timer?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private pending?: (result: Reply | undefined) => void;
  private connected = false;
  private sent = false;
  private awaitingPong = false;
  private pushed?: TeamView;
  private lastInput?: string;
  constructor(
    private tab: number,
    private scope: Scope,
    ticket: string,
  ) {
    const url = new URL('/api/ws/companion', SWUBASE_ORIGIN);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = (this.socket = new WebSocket(url));
    socket.onopen = () => this.write({ v: 1, type: 'team.connect', ticket });
    socket.onmessage = event => this.receive(event.data);
    // Explicit local departures already removed this channel. Even a clean
    // remote shutdown should wake fallback immediately.
    socket.onclose = event => this.stop(event.code === 1000 ? 1006 : event.code);
    socket.onerror = () => this.stop();
  }
  matches(scope: Scope) {
    return (
      this.scope.client === scope.client &&
      this.scope.teamId === scope.teamId &&
      this.scope.owner === scope.owner
    );
  }
  private notify(type: string) {
    return chrome.tabs.sendMessage(
      this.tab,
      { type, owner: this.scope.owner, teamId: this.scope.teamId },
      { frameId: 0 },
    );
  }
  private write(message: TeamSocketMessage) {
    try {
      this.socket.send(JSON.stringify(message));
    } catch {
      this.stop();
    }
  }
  private async pulse() {
    // Firefox can suspend an idle background page even with an open socket.
    // Checking the tab with the browser keeps the page active for live tabs.
    if ((SWUBASE_FIREFOX && (await chrome.tabs.get(this.tab)).discarded) || this.awaitingPong)
      return this.stop();
    // A slow document load or a sleeping tab is inconclusive. Keep the
    // server lease available for a reload or the next HTTPS request.
    if (!(await this.notify('team-pulse'))) return this.stop();
    if ((await browserAccount()) !== this.scope.owner) return this.stop(4403);
    if (channels.get(this.tab) !== this || this.pending) return;
    this.awaitingPong = true;
    this.write({ v: 1, type: 'team.ping' });
  }
  private startHeartbeat() {
    this.heartbeat = setInterval(() => void this.pulse().catch(() => this.stop()), 20000);
  }
  stop(code = 1006) {
    if (channels.get(this.tab) !== this) return;
    channels.delete(this.tab);
    clearTimeout(this.timer);
    clearInterval(this.heartbeat);
    const denied = code === 4401 || code === 4403;
    if (code !== 1000 && !denied) {
      backoff(this.tab);
    }
    // Never replay a possibly committed command after losing its response.
    this.pending?.(denied ? { error: 403 } : this.sent ? { error: 503 } : undefined);
    this.pending = undefined;
    this.socket.close(code === 1000 || denied ? 1000 : 4000);
    if (code !== 1000) void this.notify(denied ? 'team-denied' : 'team-update').catch(() => {});
  }
  private receive(raw: unknown) {
    if (channels.get(this.tab) !== this) return;
    let event: TeamSocketEvent;
    try {
      event = JSON.parse(String(raw));
    } catch {
      return this.stop();
    }
    if (event?.v !== 1) return this.stop();
    if (event.type === 'team.connected' && !this.connected) {
      this.connected = true;
      this.startHeartbeat();
      this.flush?.();
      return;
    }
    if (event.type === 'team.pong') {
      this.awaitingPong = false;
      return;
    }
    if (
      !('data' in event) ||
      event.data?.team?.id !== this.scope.teamId ||
      !Array.isArray(event.data.members)
    )
      return this.stop();
    if (event.data.maintenance) event.data.maintenance = localWindow(event.data.maintenance);
    if (event.type === 'team.changed') {
      // Wake the normal controller so its account, deck and one-shot join
      // checks also apply to pushes. Coalesce bursts into the latest snapshot.
      if (!this.sent) {
        this.pushed = event.data;
        void this.notify('team-update').catch(() => {});
      }
      return;
    }
    if (event.type !== 'team.reply' || !this.sent || !this.pending) return this.stop();
    retries.delete(this.tab);
    clearTimeout(this.timer);
    this.sent = false;
    this.pending({ view: event.data, live: true });
    this.pending = undefined;
  }
  private flush?: () => void;
  sync(input: TeamSync): Promise<Reply | undefined> {
    const key = JSON.stringify({ ...input, command: undefined });
    const pushed = this.pushed;
    this.pushed = undefined;
    if (!input.command && pushed && this.lastInput === key)
      return Promise.resolve({ view: pushed, live: true });
    this.lastInput = key;
    return new Promise(resolve => {
      this.pending = resolve;
      this.timer = setTimeout(() => this.stop(), 6000);
      this.flush = () => {
        this.flush = undefined;
        this.sent = true;
        this.write({ v: 1, type: 'team.sync', input });
      };
      if (this.connected) this.flush();
    });
  }
}

export async function syncSocket(
  tab: number,
  owner: string,
  input: TeamSync,
): Promise<Reply | undefined> {
  const { teamId, client } = input;
  const scope = { owner, teamId, client };
  let channel = channels.get(tab);
  if (channel && !channel.matches(scope)) {
    stopTeamSocket(tab);
    channel = undefined;
  }
  if (!channel) {
    if ((retries.get(tab)?.at ?? 0) > Date.now()) return;
    try {
      const response = await fetch(SWUBASE_ORIGIN + '/api/karabast-recordings/teams/socket', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: { 'X-Swubase-Account': owner, 'Content-Type': 'application/json' },
        body: JSON.stringify({ teamId, client }),
      });
      if (response.status === 401 || response.status === 403) return { error: response.status };
      if (!response.ok) throw Error();
      const { ticket } = await response.json();
      if (typeof ticket !== 'string') throw Error();
      // A fresh authenticated admission supersedes any previous account check.
      accountCheck = undefined;
      channel = new Channel(tab, scope, ticket);
      channels.set(tab, channel);
    } catch {
      backoff(tab);
      return;
    }
  }
  return channel.sync(input);
}
