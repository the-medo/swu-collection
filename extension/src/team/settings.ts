import { el, icon } from '../decks/elements.ts';
import { teamSettings, type Settings } from './service.ts';

let revision = 0;
export async function showTeamSettings(owner?: string) {
  const box = document.querySelector<HTMLElement>('#team')!;
  const current = ++revision;
  box.hidden = true;
  box.replaceChildren();
  if (!owner) return;
  const config = await teamSettings(owner);
  if (current !== revision || !config) return;
  const { teams, maintenance, forTeam, save: persist } = config;
  let prefs = config.prefs;
  const heading = el('div', 'line', icon('team'));
  const select = teams.length > 1 ? el('select') : undefined;
  if (select) {
    select.setAttribute('aria-label', 'Active team');
    for (const t of teams) select.add(new Option(t.name, t.id));
    select.onchange = () => void save(forTeam(select.value));
    heading.append(select);
  } else heading.append(el('strong', '', teams[0].name));
  const count = el('small');
  heading.append(count);
  const help = el('p');
  help.setAttribute('role', 'status');
  const switches = new Map<keyof Omit<Settings, 'teamId'>, HTMLButtonElement>();
  box.append(heading);
  if (maintenance) {
    const note = el('p');
    box.append(note);
    const tick = () => {
      if (current !== revision) return;
      const seconds = Math.ceil((maintenance.deadline - Date.now()) / 1000);
      if (maintenance.paused || seconds <= 0) {
        note.textContent =
          'Team matchmaking paused for maintenance. Decks and recordings stay available.';
      } else {
        note.textContent =
          'Invites paused. Waiting pairs clear in ' +
          Math.floor(seconds / 60) +
          ':' +
          String(seconds % 60).padStart(2, '0') +
          '.';
        setTimeout(tick, 1000);
      }
    };
    tick();
  }
  for (const [key, text] of [
    ['show', 'Show online teammates'],
    ['online', 'Appear online'],
    ['details', 'Share match details'],
    ['spectate', 'Let teammates spectate'],
  ] as const) {
    const toggle = el('button', 'team-switch');
    toggle.type = 'button';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-label', text);
    toggle.onclick = () => void save({ ...prefs, [key]: !prefs[key] });
    switches.set(key, toggle);
    box.append(el('div', 'line', el('span', 'copy', text), toggle));
  }
  function paint() {
    if (select) select.value = prefs.teamId;
    const selected = teams.find(t => t.id === prefs.teamId);
    count.textContent = (selected?.online ?? 0) + ' online';
    for (const [field, toggle] of switches) {
      toggle.setAttribute('aria-checked', String(!!prefs[field]));
      toggle.disabled = (field === 'details' || field === 'spectate') && !prefs.online;
    }
    let message = 'You appear offline. Turn on Appear online to send and receive team invites.';
    if (prefs.online) {
      message = prefs.details
        ? 'Your team sees your status, leader, base, format, game and round.'
        : 'Your team sees your online and in-game status.';
      if (prefs.spectate)
        message += ' They can watch games that allow spectators, including private games.';
    }
    help.replaceChildren(icon('lock'), el('span', '', message));
  }
  async function save(next: Settings) {
    try {
      await persist(next);
      prefs = next;
      paint();
    } catch {
      paint();
      help.textContent = 'Could not save your team settings.';
    }
  }
  box.append(help);
  paint();
  box.hidden = false;
}
