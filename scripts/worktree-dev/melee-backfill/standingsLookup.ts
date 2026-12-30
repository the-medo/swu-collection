import { parseHTML } from 'linkedom';
import { detailsIdentity, readEntrant } from '../../../server/lib/melee/identity.ts';
import { parseMeleeProfile } from '../../../server/lib/melee/profile.ts';
import { meleeProfileUrl, meleeUsernameSchema } from '../../../shared/lib/meleeConnection.ts';
import { eventId, isGuid } from './inventory.ts';
import { requestDocument, type Failure, type RequestPage } from './lookup.ts';

export type Job = {
  id: number;
  stage: 'view' | 'page' | 'details' | 'profile';
  event: string;
  round: number | null;
  offset: number;
  total: number | null;
  username: string | null;
  entrant: number | null;
  deck: string | null;
  guid: string | null;
  retries: number;
};

type Link = { deck: string; entrant: number; username: string };
type Observation =
  | { stage: 'view'; round: number }
  | { stage: 'page'; links: Link[]; total: number; offset: number }
  | { stage: 'details' | 'profile'; guid: string };

type Success = Observation & { kind: 'success'; retryAt?: number };
export type Outcome = Success | Failure;
const conflict = (reason: string): Failure => ({ kind: 'conflict', reason });
const layout = (reason: string): Failure => ({ kind: 'layout', reason });
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;

function view(job: Job, html: string): Outcome {
  const { document } = parseHTML(html);
  const field = document.querySelectorAll('input#tournament-id');
  if (field.length !== 1) return layout('missing-tournament-marker');
  if (field[0]!.getAttribute('value') !== job.event) return conflict('event-mismatch');
  const rounds = document.querySelectorAll(
    '#standings-round-selector-container button.round-selector',
  );
  const round = Number(rounds[rounds.length - 1]?.getAttribute('data-id'));
  if (!positive(round)) return layout('missing-standings');
  return { kind: 'success', stage: 'view', round };
}

function standings(job: Job, text: string): Outcome {
  const page = JSON.parse(text);
  const total = page.recordsTotal;
  if (
    !Number.isSafeInteger(total) ||
    total < 0 ||
    total > 100000 ||
    !Array.isArray(page.data) ||
    page.data.length > 500 ||
    (page.recordsFiltered != null && page.recordsFiltered !== total) ||
    (job.total !== null && total !== job.total)
  )
    return layout('changed-standings');
  const offset = job.offset + page.data.length;
  if (offset > total || (!page.data.length && offset < total))
    return layout('incomplete-standings');
  const links: Link[] = [];
  for (const row of page.data) {
    if (String(row.TournamentId) !== job.event || Number(row.RoundId) !== job.round)
      return conflict('standing-mismatch');
    if (!Array.isArray(row.Team?.Players)) return layout('invalid-team');
    if (row.Team.Players.length !== 1) continue;
    const player = readEntrant(row.Team.Players[0]);
    if (!player.entrantId || !player.username) continue;
    if (row.Decklists == null) continue;
    if (!Array.isArray(row.Decklists)) return layout('invalid-lists');
    for (const d of row.Decklists) {
      const deck = String(d.DecklistId ?? d.id ?? '').toLowerCase();
      if (!isGuid(deck) || !positive(d.PlayerId)) continue;
      if (d.PlayerId !== player.entrantId) return conflict('entrant-mismatch');
      links.push({ deck, entrant: player.entrantId, username: player.username });
    }
  }
  return { kind: 'success', stage: 'page', links, total, offset };
}

function details(job: Job, text: string): Outcome {
  const data = JSON.parse(text);
  const person = detailsIdentity(data);
  if (!person || !Array.isArray(data.decklists))
    return { kind: 'unexpected', reason: 'missing-account' };
  if (person.username.toLowerCase() !== job.username!.toLowerCase())
    return conflict('changed-username');
  const matching = data.decklists.filter(
    (d: { DecklistId?: string; id?: string }) =>
      String(d.DecklistId ?? d.id ?? '').toLowerCase() === job.deck,
  );
  if (
    matching.length !== 1 ||
    (matching[0].PlayerId != null && matching[0].PlayerId !== job.entrant)
  )
    return conflict('details-list-mismatch');
  return { kind: 'success', stage: 'details', guid: person.guid };
}

// Same public pages and form used by the player report. No ambient session or redirects.
export function observe(job: Job, request: RequestPage, now: () => number): Promise<Outcome> {
  if (!eventId.test(job.event)) throw Error('Invalid event');
  let path: string;
  let body: URLSearchParams | undefined;
  const html = job.stage === 'view' || job.stage === 'profile';
  const headers: Record<string, string> = {
    Accept: html ? 'text/html' : 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36',
  };
  switch (job.stage) {
    case 'view':
      path = '/Tournament/View/' + job.event;
      break;
    case 'page':
      if (!positive(job.round)) throw Error('Invalid round');
      path = '/Standing/GetRoundStandings';
      headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
      body = new URLSearchParams({
        draw: String(job.offset + 1),
        start: String(job.offset),
        length: '500',
        'order[0][column]': '0',
        'order[0][dir]': 'asc',
        'columns[0][data]': 'Rank',
        'search[value]': '',
        'search[regex]': 'false',
        roundId: String(job.round),
      });
      break;
    case 'details':
      if (!positive(job.entrant) || !job.deck || !isGuid(job.deck)) throw Error('Invalid entrant');
      path = '/Player/GetPlayerDetails?id=' + job.entrant;
      break;
    case 'profile':
      path = new URL(meleeProfileUrl(meleeUsernameSchema.parse(job.username))).pathname;
      break;
  }
  return requestDocument<Success>(
    request,
    now,
    'https://melee.gg' + path,
    html ? 'html' : 'json',
    headers,
    text => {
      switch (job.stage) {
        case 'view':
          return view(job, text);
        case 'page':
          return standings(job, text);
        case 'details':
          return details(job, text);
        case 'profile': {
          const profile = parseMeleeProfile(text, job.username!);
          return profile.meleeUserId === job.guid
            ? { kind: 'success', stage: 'profile', guid: profile.meleeUserId }
            : conflict('profile-mismatch');
        }
      }
    },
    body,
  );
}
