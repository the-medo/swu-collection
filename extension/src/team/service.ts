import { localWindow, stopTeamSocket, syncSocket } from './socket.ts';
import {
  teamSync,
  type TeamInfo,
  type TeamMaintenance,
  type TeamSync,
  type TeamView,
} from '../../../shared/karabast/team.ts';
declare const SWUBASE_ORIGIN: string;
export type Settings = {
  teamId: string;
  online: boolean;
  show: boolean;
  details: boolean;
  spectate?: boolean;
};
const keyFor = (owner: string) => 'team:' + owner;
const tabKey = (tab: number) => 'team-tab:' + tab;
type Lease = {
  owner: string;
  teamId: string;
  client: string;
  joining?: string;
  sent?: { id: string; deck: string };
};
export type TeamReply = {
  live?: boolean;
  view?: TeamView;
  error?: number;
  deck?: string;
  attempted?: boolean;
};

async function request(owner: string, body?: TeamSync) {
  return fetch(SWUBASE_ORIGIN + '/api/karabast-recordings/teams', {
    method: body ? 'POST' : 'GET',
    credentials: 'include',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
    headers: {
      'X-Swubase-Account': owner,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}
async function listTeams(
  owner: string,
): Promise<{ teams: (TeamInfo & { online: number })[]; maintenance?: TeamMaintenance }> {
  const res = await request(owner);
  if (res.status === 401 || res.status === 403) return { teams: [] };
  if (!res.ok) throw Error('Could not load teams.');
  const { data, maintenance } = await res.json();
  return {
    teams: Array.isArray(data) ? data : [],
    maintenance: maintenance && localWindow(maintenance),
  };
}
// Keep the existing account key for upgrades. Only a confirmed membership
// may get defaults, and switching back restores any previous opt-outs.
export async function teamSettings(owner: string) {
  const { teams, maintenance } = await listTeams(owner);
  if (!teams.length) return;
  const key = keyFor(owner);
  const historyKey = 'team-choices:' + owner;
  const stored = await chrome.storage.local.get([key, historyKey]);
  const saved = stored[key] as Settings | undefined;
  const choices = (stored[historyKey] ?? {}) as Record<string, Settings>;
  if (saved) choices[saved.teamId] = saved;
  function forTeam(teamId: string): Settings {
    return choices[teamId] ?? { teamId, online: true, show: true, details: true, spectate: true };
  }
  async function save(next: Settings) {
    // Save the previous team's choices too, even on an automatic fallback
    // from a pre-0.14 installation with only the active team key.
    await chrome.storage.local.set({
      [key]: next,
      [historyKey]: { ...choices, [next.teamId]: next },
    });
    choices[next.teamId] = next;
  }
  const prefs = forTeam(teams.find(t => t.id === saved?.teamId)?.id ?? teams[0].id);
  if (saved?.teamId !== prefs.teamId) await save(prefs);
  return { teams, maintenance, prefs, forTeam, save };
}
export async function leaveTeam(tab: number) {
  stopTeamSocket(tab);
  const key = tabKey(tab);
  const lease = (await chrome.storage.session.get(key))[key] as Lease | undefined;
  if (!lease) return;
  await chrome.storage.session.remove(key);
  await request(lease.owner, {
    teamId: lease.teamId,
    client: lease.client,
    activity: { state: 'offline' },
  }).catch(() => {});
}
type TeamMessage = Partial<TeamSync> & { owner?: string; deck?: string; home?: boolean };
export function teamPayload(prefs: Settings, client: string, message: TeamMessage) {
  const { command } = message;
  // Don't forward page events, raw observations or details when sharing is disabled.
  const activity = !prefs.online
    ? { state: 'offline' }
    : message.activity?.state === 'playing' && !prefs.details
      ? { state: 'playing' }
      : message.activity;
  return teamSync.safeParse({
    teamId: prefs.teamId,
    client,
    activity,
    spectateLobbyId:
      prefs.online && prefs.spectate === true && activity?.state === 'playing'
        ? message.spectateLobbyId
        : undefined,
    focused: prefs.online ? message.focused : undefined,
    command: (command?.type === 'spectate' ? prefs.show && message.home : prefs.online)
      ? command
      : undefined,
  });
}

export async function teamMessage(message: TeamMessage, tab: number): Promise<TeamReply> {
  const { owner, teamId, command } = message;
  if (!owner || !teamId) return { error: 403 };
  const key = keyFor(owner);
  const prefs = (await chrome.storage.local.get(key))[key] as Settings | undefined;
  const storage = chrome.storage.session,
    id = tabKey(tab);
  let lease = (await storage.get(id))[id] as Lease | undefined;
  if (lease && (lease.owner !== owner || lease.teamId !== teamId)) {
    await leaveTeam(tab);
    lease = undefined;
  }
  if (!prefs || prefs.teamId !== teamId || (!prefs.show && !prefs.online)) {
    await leaveTeam(tab);
    return { error: 403 };
  }
  if (!lease) {
    lease = { owner, teamId, client: crypto.randomUUID() };
    await storage.set({ [id]: lease });
  }
  const body = teamPayload(prefs, lease.client, message);
  if (!body.success) return { error: 400 };
  const socket = await syncSocket(tab, owner, body.data);
  let view: TeamView;
  if (socket) {
    if (!socket.view) return { error: socket.error };
    view = socket.view;
  } else {
    const response = await request(owner, body.data);
    if (!response.ok) return { error: response.status };
    view = (await response.json()).data;
    if (view.maintenance) view.maintenance = localWindow(view.maintenance);
  }
  const invitation = view.invitation;
  // Bind the selected deck and version to this invitation across page loads.
  // This reference stays in extension session storage and never enters teamSync.
  if (invitation?.host && !view.error && command?.type === 'invite' && message.deck) {
    lease.sent = { id: invitation.id, deck: message.deck };
    await storage.set({ [id]: lease });
  }
  if (view.maintenance?.paused && (lease.sent || lease.joining)) {
    delete lease.joining;
    delete lease.sent;
    await storage.set({ [id]: lease });
  }
  if (lease.sent && lease.sent.id !== invitation?.id) {
    delete lease.sent;
    await storage.set({ [id]: lease });
  }
  // Persist the attempt before responding. If a failed native join lands on
  // the homepage again, the next document must not navigate in a loop.
  const attempted = !!invitation && invitation.id === lease.joining;
  if (message.home && invitation?.lobbyId && !attempted) {
    lease.joining = invitation.id;
    await storage.set({ [id]: lease });
  }
  return { live: socket?.live, view, deck: lease.sent?.deck, attempted };
}
