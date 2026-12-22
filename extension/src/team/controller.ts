import { z } from 'zod';
import {
  matchDetails,
  matchFormat,
  series,
  type Activity,
  type Invitation,
  type TeamCommand,
  type Teammate,
} from '../../../shared/karabast/team.ts';
import { keyFor, type Settings, type TeamReply } from './service.ts';
import { teamUI, terminal, type Model } from './view.ts';
import type { TeamDeck } from '../decks/host.ts';
import type { Signal } from './activity.ts';

const signalSchema = z.strictObject({
  playing: z.boolean(),
  finished: z.boolean(),
  details: matchDetails.optional().catch(undefined),
  spectateLobbyId: z.uuid().optional().catch(undefined),
  privateLobby: z
    .strictObject({
      id: z.uuid(),
      owner: z.boolean(),
      bestOf: series,
      format: matchFormat,
      joined: z.boolean(),
    })
    .optional()
    .catch(undefined),
});
const path = () => location.pathname.toLowerCase().replace(/\/$/, '');
const home = () => path() === '';
const lobby = () => path() === '/lobby';
const board = () =>
  path() === '/gameboard' && new URLSearchParams(location.search).get('spectator') !== 'true';

const deckKey = ({ deck }: TeamDeck) => JSON.stringify([deck.id, deck.versionId ?? null]);
const selectAgain =
  'Select the original SWUBASE deck and format to open this lobby, or cancel the invitation.';
const send = (message: object) => chrome.runtime.sendMessage(message);
function presence(active: boolean) {
  window.dispatchEvent(new CustomEvent('swubase:presence', { detail: active }));
}

export function watchTeam(getDeck: (owner: string) => TeamDeck | undefined) {
  let settings: Settings | undefined,
    owner = '',
    revision = 0;
  let signal: Signal | undefined, model: Model | undefined;
  let watchdog = false;
  let timer = 0,
    request = false,
    again = false,
    queued: TeamCommand | undefined;
  let sent: string | undefined,
    creating = '',
    joining = '',
    dismissed = '',
    returning = false;
  const render = teamUI({
    command,
    compose,
    dismiss: () => {
      if (!model) return;
      if (model.view.invitation && terminal(model.view.invitation)) {
        dismissed = model.view.invitation.id;
        delete model.view.invitation;
      }
      model.message = undefined;
      render(model);
    },
  });
  function warn(text: string) {
    if (model) {
      model.message = text;
      render(model);
    }
  }
  function clearNewRequests() {
    if (queued?.type === 'invite' || queued?.type === 'spectate') queued = undefined;
  }
  function paused() {
    const m = model?.view.maintenance;
    return !!m && (m.paused || Date.now() >= m.deadline);
  }
  function compose(player?: Teammate, mode?: 1 | 3) {
    if (!model || model.busy || model.view.maintenance) return;
    model.message = undefined;
    model.composing = undefined;
    if (player) {
      const choice = getDeck(owner);
      if (!choice) return warn('Select a SWUBASE deck on Karabast before inviting a teammate.');
      const bestOf = mode ?? (choice.allows(3) ? 3 : 1);
      if (!choice.allows(bestOf)) return warn('Check the match type in Create Lobby.');
      model.composing = { choice, mode: bestOf, player };
    }
    render(model);
  }
  function command(cmd: TeamCommand) {
    if (!model || model.busy || !settings || paused()) return;
    if (model.view.maintenance && (cmd.type === 'invite' || cmd.type === 'spectate')) return;
    if (cmd.type === 'spectate' ? !settings.show || !home() : !settings.online) return;
    if (cmd.type === 'invite') {
      const chosen = model.composing?.choice;
      model.composing = undefined;
      const current = getDeck(owner);
      if (
        !chosen ||
        !current ||
        deckKey(current) !== deckKey(chosen) ||
        current.format !== chosen.format ||
        !current.allows(cmd.bestOf)
      )
        return warn('Deck or match type changed. Invite again to confirm.');
      sent = deckKey(chosen);
    }
    model.busy = true;
    model.message = undefined;
    queued = cmd;
    render(model);
    wake();
  }
  function activity(): Activity {
    if (!settings?.online) return { state: 'offline' };
    if (home() || (signal?.finished && !signal.playing)) return { state: 'available' };
    if (!board() && !signal?.playing) return { state: 'busy' };
    return {
      state: 'playing',
      details: settings.details && signal?.playing ? signal?.details : undefined,
    };
  }
  function wake(delay = 0) {
    if (!settings) return;
    if (request) {
      again = true;
      return;
    }
    clearTimeout(timer);
    watchdog = delay === 45000;
    timer = window.setTimeout(sync, delay);
  }
  // Only the tab that issued the invitation can submit the native form. A
  // successful server claim spans reloads and prevents repeat submissions.
  async function advance(
    i: Invitation,
    cmd: TeamCommand | undefined,
    epoch: number,
    attempted: boolean,
  ) {
    const { id, status, host, format, bestOf } = i;
    if (paused() || terminal(i) || status === 'pending' || queued) return;
    const mine = signal?.privateLobby;
    if (host) {
      if (status === 'accepted' && i.other.state === 'available' && home()) {
        // The picker may still be restoring the chosen deck after a reload.
        // Leave the invitation accepted until the correct form is ready.
        const current = getDeck(owner);
        if (!sent) {
          command({ type: 'cancel', id });
          warn('The previous deck selection is unavailable. Select your deck and invite again.');
          return;
        }
        if (
          !current ||
          deckKey(current) !== sent ||
          current.format !== format ||
          !current.allows(bestOf)
        ) {
          warn(selectAgain);
          return;
        }
        if (cmd?.type !== 'open') command({ type: 'open', id });
        return;
      }
      if (status !== 'opening') return;
      if (cmd?.type === 'open' && cmd.id === id && home() && creating !== id) {
        const choice = getDeck(owner);
        if (
          !choice ||
          deckKey(choice) !== sent ||
          choice.format !== format ||
          !choice.allows(bestOf)
        ) {
          command({ type: 'cancel', id });
          warn('Your deck or match type changed. Send a new invitation.');
          return;
        }
        creating = id;
        signal = undefined;
        try {
          await choice.create(
            bestOf,
            () =>
              revision === epoch &&
              !paused() &&
              home() &&
              !queued &&
              model?.view.invitation?.id === id,
          );
        } catch {
          if (epoch !== revision) return;
          command({ type: 'cancel', id });
          warn('Could not verify a private lobby. Check Karabast’s Create Lobby settings.');
        }
      }
      if (creating !== id) {
        // A reload or a lost claim response means the previous document may
        // already have submitted the form. Never submit twice or link an
        // unrelated lobby that happens to have the same settings.
        command({ type: 'cancel', id });
        warn('Lobby creation was interrupted. Check Karabast before inviting again.');
        return;
      }
      if (
        lobby() &&
        mine?.owner &&
        !mine.joined &&
        mine.format === format &&
        mine.bestOf === bestOf &&
        cmd?.type !== 'lobby'
      )
        command({ type: 'lobby', id, lobbyId: mine.id });
      return;
    }
    if ((board() || lobby()) && signal?.finished && !signal.playing && !returning) {
      // Use Karabast's own exit action so a completed match is disconnected
      // cleanly. Never leave a running match or click a concede/requeue action.
      const button = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[role=dialog] button,[role=tabpanel] button'),
      ).find(
        b =>
          b.matches(':enabled') &&
          b.getClientRects().length &&
          /^return home$/i.test(b.textContent.trim()),
      );
      if (button) {
        returning = true;
        button.click();
      }
    }
    if (status !== 'ready') return;
    if (
      lobby() &&
      mine &&
      mine.id === new URLSearchParams(location.search).get('lobbyId') &&
      !mine.owner &&
      mine.joined &&
      mine.format === format &&
      mine.bestOf === bestOf
    ) {
      if (cmd?.type !== 'joined') command({ type: 'joined', id, lobbyId: mine.id });
    } else if (home() && joining !== id && i.lobbyId && z.uuid().safeParse(i.lobbyId).success) {
      if (attempted) {
        command({ type: 'cancel', id });
        warn('Could not join the private lobby. Ask your teammate for a new invitation.');
        return;
      }
      joining = id;
      // Never navigate to a URL supplied by a teammate or page event.
      location.assign('/lobby?lobbyId=' + encodeURIComponent(i.lobbyId));
    }
  }
  async function sync() {
    if (request || !settings || !chrome.runtime.id) return;
    if (!document.body) {
      wake(150);
      return;
    }
    const epoch = revision,
      cmd = queued;
    const current = activity();
    queued = undefined;
    request = true;
    let wait = 5000;
    try {
      const reply: TeamReply = await send({
        type: 'team-sync',
        owner,
        teamId: settings.teamId,
        activity: current,
        spectateLobbyId:
          settings.spectate && board() && current.state === 'playing' && signal?.playing
            ? signal.spectateLobbyId
            : undefined,
        home: home(),
        focused: document.hasFocus(),
        command: cmd,
        deck: cmd?.type === 'invite' ? sent : undefined,
      });
      if (epoch !== revision || !settings) return;
      if (!reply?.view) {
        if (reply?.error === 401 || reply?.error === 403) {
          void configure(false);
          return;
        }
        throw Error();
      }
      if (reply.live) wait = 45000;
      const view = reply.view;
      if (cmd?.type === 'spectate' && home() && !view.error && !view.maintenance) {
        const lobbyId = z.uuid().safeParse(view.spectateLobbyId);
        if (lobbyId.success) {
          // Let Karabast authenticate the viewer and enforce the lobby rules.
          location.assign('/spectate?lobbyId=' + encodeURIComponent(lobbyId.data));
          return;
        }
        view.error = 'This game is no longer available to spectate.';
      }
      if (view.invitation?.id === dismissed) delete view.invitation;
      if (view.maintenance) {
        if (view.maintenance.paused) {
          sent = undefined;
          creating = joining = '';
          queued = undefined;
        } else clearNewRequests();
      }
      const i = view.invitation;
      if (i?.host && reply.deck) sent = reply.deck;
      const live =
        !home() && !(i && terminal(i)) && !(lobby() && view.invitation?.status === 'ready');
      model = {
        view,
        live,
        inLobby: lobby(),
        online: settings.online,
        show: settings.show,
        busy: !!queued,
        composing: !view.maintenance && !i && home() ? model?.composing : undefined,
        message:
          view.error ??
          (model?.message === unreachable || (model?.message === selectAgain && !i)
            ? undefined
            : model?.message),
      };
      render(model);
      if (i && !terminal(i)) {
        await advance(i, cmd, epoch, !!reply.attempted);
        // A restored deck form or the native Return Home button can mount later.
        if (
          !reply.live ||
          (i.status === 'accepted' &&
            (i.host ? model?.message === selectAgain : signal?.finished && !returning))
        )
          wait = 2000;
      }
    } catch {
      if (epoch !== revision) return;
      if (model) {
        model.busy = false;
        warn(unreachable);
      }
      wait = 10000;
    } finally {
      request = false;
      wake(again || queued ? 0 : wait);
      again = false;
    }
  }
  const unreachable = 'Team connection interrupted. Reconnecting…';
  async function configure(check = true) {
    const epoch = ++revision;
    clearTimeout(timer);
    const previous = settings;
    if (previous) presence(false);
    settings = undefined;
    model = undefined;
    queued = undefined;
    render();
    if (!check || !chrome.runtime.id) {
      presence(false);
      signal = undefined;
      return;
    }
    const keys = await chrome.storage.local.getKeys();
    if (epoch !== revision) return;
    const teamKeys = keys.filter(k => k.startsWith('team:'));
    if (!teamKeys.length) {
      if (previous) void send({ type: 'team-leave' }).catch(() => {});
      presence(false);
      return;
    }
    const result = await send({ type: 'deck-account' }).catch(() => null);
    if (epoch !== revision) return;
    if (!result?.owner) {
      signal = undefined;
      presence(false);
      if (![401, 403].includes(result?.error))
        timer = window.setTimeout(() => void configure(), 10000);
      else void send({ type: 'team-leave' }).catch(() => {});
      return;
    }
    const changed = owner !== result.owner;
    if (owner && changed) signal = undefined;
    owner = result.owner;
    const key = keyFor(owner);
    const prefs = (await chrome.storage.local.get(key))[key] as Settings | undefined;
    if (epoch !== revision) return;
    if (changed || !prefs?.online || prefs.teamId !== previous?.teamId) {
      sent = undefined;
      creating = joining = dismissed = '';
      returning = false;
    }
    if (!prefs?.online) {
      presence(false);
      signal = undefined;
    }
    if (!prefs || (!prefs.online && !prefs.show)) {
      signal = undefined;
      void send({ type: 'team-leave' }).catch(() => {});
      return;
    }
    settings = prefs;
    presence(prefs.online);
    wake();
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (!settings || message.owner !== owner || message.teamId !== settings.teamId) return;
    if (message.type === 'team-denied') void configure(false);
    if (message.type === 'team-update') wake();
    if (message.type === 'team-pulse') {
      // If the worker disappears this watchdog will reconnect from the tab.
      if (watchdog && !request) wake(45000);
      respond(true);
    }
  });
  window.addEventListener('swubase:activity', event => {
    const raw = (event as CustomEvent).detail;
    if (typeof raw !== 'string' || raw.length > 1500) return;
    try {
      const data = signalSchema.safeParse(JSON.parse(raw));
      if (!data.success) return;
      signal = data.data;
      if (settings?.online) wake(350);
    } catch {
      /* Ignore foreign page events. */
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && Object.keys(changes).some(k => k.startsWith('team:'))) void configure();
  });
  let route = location.pathname;
  const navigation = new MutationObserver(() => {
    if (route === location.pathname) return;
    route = location.pathname;
    if (home()) {
      signal = undefined;
      returning = false;
    }
    if (model) {
      model.live = !home() && !lobby();
      model.inLobby = lobby();
      model.composing = undefined;
      render(model, true);
    }
    wake(200);
  });
  navigation.observe(document, { subtree: true, childList: true });
  window.addEventListener('focus', () => {
    if (settings) wake();
    else void configure();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) void configure();
  });
  void configure();
}
