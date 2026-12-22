import type {
  Invitation,
  Member,
  TeamCommand,
  Teammate,
  TeamView,
} from '../../../shared/karabast/team.ts';
import { art, brandMark, button, cardImage, el, icon } from '../decks/elements.ts';
import type { TeamDeck } from '../decks/host.ts';
import css from './team.css' with { type: 'text' };
import skyline from '../../skyline.svg' with { type: 'text' };

declare const SWUBASE_TEAM_CARDS: Record<string, { title: string; front?: string }>;
const cards = SWUBASE_TEAM_CARDS;
const format = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
type Icon = Parameters<typeof icon>[0];
const line = (...children: (string | Node)[]) => el('div', 'line', ...children);
const sub = (text: string) => el('p', 'muted', text);
const stack = (...children: (string | Node)[]) => el('div', 'stack', ...children);
const kicker = (name: Icon, text: string) => el('div', 'kicker', icon(name), text);
function action(label: string, run: () => void, cls = '', name?: Icon) {
  const b = button(
    cls,
    label,
    e => {
      if (e.isTrusted) run();
    },
    ...(name ? [icon(name)] : []),
    label,
  );
  return b;
}
function close(label: string, run: () => void) {
  return button(
    'close',
    label,
    e => {
      if (e.isTrusted) run();
    },
    icon('x'),
  );
}
function avatar(member: Member) {
  const circle = el('span', 'avatar', Array.from(member.name).slice(0, 2).join('').toUpperCase());
  if (member.image && URL.canParse(member.image)) {
    const url = new URL(member.image);
    if (
      url.protocol === 'https:' &&
      /^(images\.swubase\.com|avatars\.githubusercontent\.com|lh\d+\.googleusercontent\.com)$/.test(
        url.hostname,
      )
    ) {
      const img = el('img');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.onerror = () => img.remove();
      img.src = url.href;
      circle.append(img);
    }
  }
  return circle;
}
function match(member: Teammate) {
  const details = member.state === 'playing' ? member.details : undefined;
  const leader =
    details?.leader && Object.hasOwn(cards, details.leader) ? cards[details.leader] : null;
  const base = details?.base && Object.hasOwn(cards, details.base) ? cards[details.base] : null;
  const pair = el('span', 'pair');
  for (const card of [base, leader]) if (card?.front) pair.append(cardImage(card.front, ''));
  const summary = details
    ? [
        leader?.title ?? format(details.format),
        'Bo' + details.bestOf,
        details.bestOf === 3 && details.game ? 'G' + details.game : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : member.state === 'playing'
      ? 'In game'
      : member.state === 'busy'
        ? 'On Karabast'
        : 'Available now';
  return { summary, pair, round: details?.round };
}

export type Model = {
  view: TeamView;
  show: boolean;
  online: boolean;
  composing?: { player: Teammate; mode: 1 | 3; choice: TeamDeck };
  message?: string;
  busy: boolean;
  live: boolean;
  inLobby: boolean;
};
type Controls = {
  command: (command: TeamCommand) => void;
  compose: (player?: Teammate, mode?: 1 | 3) => void;
  dismiss: () => void;
};
function roster(model: Model, events: Controls) {
  const { view } = model;
  const mark = brandMark();
  mark.alt = 'SWUBASE';
  const list = el('div', 'roster');
  for (const [state, title] of [
    ['available', 'Available'],
    ['playing', 'In game'],
    ['busy', 'Busy'],
    ['offline', 'Offline'],
  ] as const) {
    const players = view.members.filter(p => p.state === state);
    if (!players.length) continue;
    const group = el(
      'section',
      state,
      el('div', 'heading', title, el('b', '', String(players.length))),
    );
    const rows = el('div', 'rows');
    for (const p of players) {
      if (state === 'offline') {
        rows.append(el('div', 'mini', avatar(p), el('b', '', p.name)));
        continue;
      }
      const { summary, pair, round } = match(p);
      const label = line(el('strong', '', p.name));
      const description = sub(summary);
      description.title = summary;
      if (round) label.append(el('small', 'round', 'R' + round));
      const key = p.state === 'playing' ? p.spectateKey : undefined;
      const invite = action(
        key ? 'Invite' : 'Invite to game',
        () => events.compose(p),
        state !== 'available' ? 'outline' : 'primary',
        'invite',
      );
      invite.setAttribute('aria-label', 'Invite ' + p.name + ' to game');
      invite.disabled = !!view.maintenance || !model.online || model.busy || !!view.invitation;
      const controls = el('div', 'row-actions');
      if (key) {
        const watch = action(
          'Spectate',
          () => events.command({ type: 'spectate', target: p.id, key }),
          'watch',
          'watch',
        );
        watch.setAttribute('aria-label', 'Spectate ' + p.name);
        watch.disabled = model.busy || !!view.invitation;
        controls.append(watch);
      }
      controls.append(invite);
      rows.append(el('div', 'row', avatar(p), stack(label, description), pair, controls));
    }
    group.append(rows);
    list.append(group);
  }
  if (!view.members.length)
    list.append(sub('Your teammates will appear here when they join the team.'));
  if (!model.online)
    list.prepend(
      sub('You appear offline. Turn on Appear online in Companion to invite teammates.'),
    );
  const heading = el('header', '', mark, el('h2', '', view.team.name));
  heading.style.backgroundImage =
    'linear-gradient(90deg,#0e2420ed,transparent 95%),url("data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(skyline) +
    '")';
  return el('div', 'team', heading, list);
}

function composer({ choice, player, mode }: NonNullable<Model['composing']>, events: Controls) {
  const { deck } = choice;
  const cancel = () => events.compose();
  const modes = el('div', 'modes');
  for (const n of [1, 3] as const) {
    const b = action('Best of ' + n, () => events.compose(player, n), mode === n ? 'selected' : '');
    b.disabled = !choice.allows(n);
    b.setAttribute('aria-pressed', String(mode === n));
    modes.append(b);
  }
  const note =
    player.state !== 'available'
      ? 'If ' +
        player.name +
        ' accepts, the private lobby opens for both of you after their current match.'
      : 'You’ll both enter the private lobby once ' + player.name + ' accepts.';
  const send = () =>
    events.command({ type: 'invite', target: player.id, bestOf: mode, format: choice.format });
  return el(
    'section',
    'box compose',
    line(kicker('send', 'Invite to game'), close('Close invitation', cancel)),
    line(avatar(player), stack(el('h2', '', player.name), sub(match(player).summary))),
    el(
      'div',
      'deck',
      art(deck),
      stack(
        el('small', '', 'YOUR DECK'),
        el('strong', '', deck.name),
        sub(deck.leader + ' · ' + deck.base),
      ),
    ),
    el(
      'div',
      'field',
      line(
        el('b', '', 'Match type'),
        el('span', 'private', icon('lock'), 'Private · ' + format(choice.format)),
      ),
      modes,
    ),
    line(icon('recent'), sub(note)),
    el('div', 'actions', action('Cancel', cancel), action('Send invite', send, 'primary', 'send')),
  );
}
export const terminal = (i: Invitation) =>
  ['declined', 'expired', 'cancelled', 'joined'].includes(i.status);
function notice(model: Model, events: Controls, i: Invitation) {
  const { id, other: p, status, host } = i;
  const cancel = () => events.command({ type: 'cancel', id });
  const info = el(
    'span',
    'private',
    icon('lock'),
    'Private · ' + format(i.format) + ' · Bo' + i.bestOf,
  );
  if (terminal(i)) {
    const joined = status === 'joined';
    const text = joined ? 'You and ' + p.name + ' joined the lobby' : 'Invitation ' + status;
    const content = stack(
      kicker(joined ? 'lock' : 'recent', model.view.team.name + (joined ? ' · Private' : '')),
      el('strong', '', text),
    );
    return el('section', 'box banner', avatar(p), content, close('Dismiss notice', events.dismiss));
  }
  if (!host && status === 'pending') {
    const live = model.live;
    const actions = el(
      'div',
      'actions',
      action('Decline', () => events.command({ type: 'decline', id })),
      action(
        live ? 'Accept for next match' : 'Accept & join',
        () => events.command({ type: 'accept', id }),
        'primary',
        'check',
      ),
    );
    if (live)
      return el(
        'section',
        'box live',
        el('div', 'strip', kicker('swords', 'Team invite'), el('span', '', model.view.team.name)),
        line(avatar(p), stack(el('h3', '', p.name + ' wants to play'), info)),
        actions,
      );
    return el(
      'section',
      'box idle',
      kicker('team', model.view.team.name),
      line(avatar(p), stack(el('h3', '', p.name), sub('invited you to play'))),
      info,
      sub('Your lobby opens when you accept.'),
      actions,
    );
  }
  if (!host) {
    const text = model.live
      ? model.inLobby
        ? 'Return home when ready'
        : 'Joining after this match'
      : status === 'ready'
        ? 'Joining private lobby…'
        : 'Waiting for the private lobby…';
    return el(
      'section',
      'box next',
      icon('check'),
      stack(el('strong', '', 'Next · ' + p.name + ' · Bo' + i.bestOf), sub(text)),
      close('Cancel next match', cancel),
    );
  }
  const pending = status === 'pending';
  const timeline = el('div', 'timeline');
  for (const [n, label] of ['Sent', pending ? 'Reply' : 'Accepted', 'Lobby'].entries()) {
    const done = n === 0 || (n === 1 && !pending);
    timeline.append(
      el('span', done ? 'done' : '', icon(done ? 'check' : n === 2 ? 'lock' : 'recent'), label),
    );
  }
  const playing = p.state !== 'available';
  const text = pending
    ? playing
      ? p.name + ' is playing. They can accept now and finish their match first.'
      : 'Waiting for ' + p.name + ' to accept.'
    : status === 'ready'
      ? 'Waiting for ' + p.name + ' to join your private lobby.'
      : playing
        ? 'The lobby will open automatically when ' + p.name + ' finishes this match.'
        : 'Opening your private lobby…';
  return el(
    'section',
    'box waiting',
    kicker(pending ? 'recent' : 'check', pending ? 'Invitation sent' : 'Invite accepted'),
    line(avatar(p), stack(el('h2', '', p.name), info)),
    sub(text),
    timeline,
    action(pending ? 'Cancel invite' : 'Cancel next match', cancel),
  );
}

function surface() {
  const host = el('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  shadow.adoptedStyleSheets = [sheet];
  return { host, shadow };
}
// Hide only the known homepage card. Keep its original nodes mounted for
// spectators, and restore every display value on opt-out or SPA navigation.
export function teamUI(events: Controls) {
  const panel = surface(),
    floating = surface();
  let native: HTMLElement | undefined,
    watch = false,
    previous = '',
    model: Model | undefined;
  let countdown = 0;
  const hidden = new Map<HTMLElement, string>();
  function restore() {
    for (const [node, display] of hidden) node.style.display = display;
    hidden.clear();
    panel.host.remove();
    native = undefined;
  }
  function hide(node: HTMLElement) {
    if (!hidden.has(node)) hidden.set(node, node.style.display);
    node.style.display = 'none';
  }
  function render(next?: Model, force = false) {
    model = next;
    if (!model) {
      clearTimeout(countdown);
      restore();
      floating.host.remove();
      previous = '';
      watch = false;
      return;
    }
    const home = location.pathname === '/';
    const title =
      home && model.show
        ? Array.from(document.querySelectorAll('h2')).find(
            n => n.textContent?.trim() === 'Public Games',
          )
        : undefined;
    const content = title?.parentElement;
    const card = content?.parentElement;
    const games =
      content &&
      Array.from(content.querySelectorAll<HTMLElement>('h3')).find(
        n => n.textContent?.trim() === 'Games in Progress',
      );
    const start = games?.parentElement;
    const valid =
      !!card &&
      !!content &&
      !!start &&
      start.parentElement === content &&
      Array.from(content.querySelectorAll('h3')).some(
        n => n.textContent?.trim() === 'Available Lobbies',
      );
    const count = games?.nextElementSibling?.textContent?.trim() ?? '';
    const key = JSON.stringify([
      location.pathname,
      watch,
      watch ? start?.previousElementSibling?.textContent?.length : 0,
      count,
      model.view,
      model.online,
      model.show,
      model.busy,
      model.message,
      model.live,
      model.composing?.player.id,
      model.composing?.mode,
    ]);
    if (
      !force &&
      previous === key &&
      native === (valid ? content : undefined) &&
      (!native || panel.host.isConnected)
    )
      return;
    previous = key;
    if (native !== content || !valid) {
      restore();
      watch = false;
    }
    floating.host.remove();
    const invitation = model.view.invitation;
    let overlay = model.composing
      ? composer(model.composing, events)
      : invitation
        ? notice(model, events, invitation)
        : undefined;
    if (overlay) {
      overlay.setAttribute('role', 'region');
      overlay.setAttribute('aria-label', 'Team invitation');
      if (model.busy) overlay.querySelectorAll('button').forEach(b => (b.disabled = true));
    }
    clearTimeout(countdown);
    let warning: HTMLElement | undefined;
    const maintenance = model.view.maintenance;
    if (maintenance) {
      const title = el('strong');
      const detail = sub('');
      warning = el('div', 'maintenance', icon('recent'), stack(title, detail));
      const tick = () => {
        const seconds = Math.ceil((maintenance.deadline - Date.now()) / 1000);
        if (maintenance.paused || seconds <= 0) {
          title.textContent = 'Team matchmaking paused';
          detail.textContent =
            model?.inLobby && invitation?.host && invitation.status === 'cancelled'
              ? 'Invite cancelled. Close any empty lobby in Karabast.'
              : 'Waiting invites cleared. Current games continue.';
        } else {
          title.textContent =
            'Team maintenance in ' +
            Math.floor(seconds / 60) +
            ':' +
            String(seconds % 60).padStart(2, '0');
          detail.textContent =
            invitation && !terminal(invitation)
              ? 'Join before the countdown ends or this invite will close.'
              : 'New invites and spectator links paused. Current games continue.';
          countdown = window.setTimeout(tick, 1000);
        }
      };
      tick();
    }
    if (valid) {
      native = content;
      for (const [node, display] of hidden) node.style.display = display;
      hidden.clear();
      if (!panel.host.isConnected) card.prepend(panel.host);
      const toggle = () => {
        watch = !watch;
        render(model, true);
      };
      if (watch && !overlay) {
        for (const n of content.children) {
          if (n === start) break;
          if (n instanceof HTMLElement) hide(n);
        }
        panel.shadow.replaceChildren(action('Back to teammates', toggle, 'back', 'back'));
      } else {
        hide(content);
        const team = roster(model, events);
        if (warning && (!overlay || (invitation && terminal(invitation)))) {
          team.querySelector('.roster')!.prepend(warning);
          warning = undefined;
        }
        const spectator = action('Games in progress', toggle, 'spectate', 'watch');
        spectator.append(el('span', '', count), icon('arrow'));
        team.append(spectator);
        if (overlay && (!invitation || !terminal(invitation))) {
          const layer = el('div', 'layer', overlay);
          team.append(layer);
          for (const child of team.children)
            if (child !== layer) (child as HTMLElement).inert = true;
          overlay = undefined;
        }
        panel.shadow.replaceChildren(team);
      }
      const style = getComputedStyle(card);
      // Karabast pads the outer MUI card. Reclaim that space without changing its layout.
      const margins = [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft]
        .map(p => '-' + p)
        .join(' ');
      const height = Math.max(380, card.clientHeight);
      panel.host.style.cssText =
        watch && !model.composing && !invitation
          ? 'display:block;'
          : 'display:block;flex:none;margin:' +
            margins +
            ';width:' +
            card.clientWidth +
            'px;height:' +
            height +
            'px;';
      if (!watch) card.scrollTop = 0;
    }
    if (model.message || overlay || warning) {
      const layer = el('div', 'float ' + (model.live ? 'board' : model.inLobby ? 'lobby' : 'home'));
      if (overlay) layer.append(overlay);
      if (warning) layer.append(warning);
      if (model.message)
        layer.append(
          el(
            'div',
            'error',
            el('span', '', model.message),
            close('Dismiss message', events.dismiss),
          ),
        );
      layer.setAttribute('aria-live', 'polite');
      floating.shadow.replaceChildren(layer);
      document.body.append(floating.host);
    }
  }
  const observer = new MutationObserver(() => {
    if (model && location.pathname === '/') render(model);
  });
  observer.observe(document, { childList: true, subtree: true });
  window.addEventListener('resize', () => {
    if (model) render(model, true);
  });
  return render;
}
