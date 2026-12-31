import { mountPicker } from './picker.ts';
import type { Shelf } from './model.ts';
import type { DeckChoice } from '../../../shared/karabast/decks.ts';
import {
  available,
  controls,
  createPrivate,
  joinQueue,
  lobbyFormat,
  modeAllowed,
  frame,
  importButton,
  surfaces,
  type DeckSurface,
} from './karabast.ts';

const request = (message: object) => chrome.runtime.sendMessage(message);
function fill(input: HTMLInputElement, value: string) {
  // Use the native setter so the host's controlled field observes the input.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function install(
  surface: DeckSurface,
  owner: string,
  shelf: Shelf,
  showAutoNotice: boolean,
  launched: boolean,
) {
  const { fields, root, lobby } = surface;
  const visible = () => fields.find(item => !item.panel?.hidden) ?? fields[0];
  const host = document.createElement('div');
  host.dataset.swubasePicker = '';
  const hidden = new Map<HTMLElement, string>();
  let disposed = false,
    submitted: string | undefined,
    original: string | undefined;
  const originalRadio = visible().field.querySelector<HTMLInputElement>(
    'input[name=deckSource]:checked',
  );

  function hide(node: HTMLElement) {
    if (!hidden.has(node)) hidden.set(node, node.style.display);
    if (node.style.display !== 'none') node.style.setProperty('display', 'none', 'important');
  }
  function matches(deckValue: string) {
    return (
      !disposed &&
      available(surface) &&
      fields.every(
        ({ field, radio }) => radio.checked && controls(field)?.input?.value === deckValue,
      )
    );
  }
  function sync() {
    if (!available(surface) || (submitted && !matches(submitted))) return false;
    const active = visible();
    if (host.nextElementSibling !== active.field) active.field.before(host);
    for (const { field } of fields) {
      const current = controls(field)!;
      hide(field);
      hide(current.section);
      if (current.checkbox instanceof HTMLElement) {
        // Unlike JSON, a link can be saved to Karabast's own library.
        // Leave that native choice visible whenever it can take effect.
        if (submitted?.startsWith('https://')) {
          if (hidden.has(current.checkbox))
            current.checkbox.style.display = hidden.get(current.checkbox)!;
          hidden.delete(current.checkbox);
        } else hide(current.checkbox);
      }
    }
    if (lobby) hide(importButton(root)!);
    return true;
  }
  function restore() {
    if (disposed) return;
    disposed = true;
    for (const { form } of fields) form?.removeEventListener('submit', guard, true);
    const current = controls(visible().field)?.input;
    if (root.isConnected && submitted && current?.value === submitted && !current.disabled) {
      fill(current, original ?? '');
      if (originalRadio?.isConnected && !originalRadio.checked) originalRadio.click();
    }
    for (const [node, display] of hidden) node.style.display = display;
    picker.close();
    host.remove();
  }
  function guard(event: Event) {
    if (disposed || !host.isConnected || !sync()) {
      // The form changed mid-submit. Leave the next attempt to the native controls.
      event.preventDefault();
      event.stopImmediatePropagation();
      restore();
      return;
    }
    if (submitted && picker.ready()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    picker.open();
  }
  async function exportDeck(id: string): Promise<string> {
    const result = await request({ type: 'deck-export', owner, id });
    if (result?.error === 401 || result?.error === 403) {
      restore();
      throw Error('Sign back in to SWUBASE.');
    }
    if (result?.error === 413)
      throw Error('This deck exceeds Karabast’s 5,000-character JSON limit.');
    if (result?.error === 404)
      throw Error('Deck no longer available. Reload the page to update your list.');
    if (result?.error === 422)
      throw Error('Check the leader, base and card list in SWUBASE. This deck cannot be imported.');
    if (!result?.input)
      throw Error('Could not load this deck. Reopen the form or choose a different deck.');
    return result.input;
  }
  async function writeDeck(deckValue: string, automatic = false) {
    const unavailable = 'Deck input unavailable. Try Karabast controls.';
    if (disposed || !available(surface)) throw Error(unavailable);
    // The host can restore saved preferences while the export is in flight.
    // Yield to a changed radio or a native link, including after React switches tabs.
    if (
      automatic &&
      ((originalRadio && !originalRadio.checked) ||
        fields.some(({ field }) => controls(field)?.input?.value))
    ) {
      restore();
      throw Error(unavailable);
    }
    const { radio, field } = visible();
    if (!radio.checked) {
      radio.click();
      await frame();
    }
    const input = controls(field)?.input;
    if (disposed || !available(surface) || !input || !radio.checked) throw Error(unavailable);
    if (automatic && fields.some(({ field }) => controls(field)?.input?.value)) {
      restore();
      throw Error(unavailable);
    }
    original ??= input.value;
    if (input.value !== deckValue) fill(input, deckValue);
    submitted = deckValue;
    // Controlled sibling panels may update on the next render. The lobby's
    // native import callback also needs the newly rendered deck value.
    if (lobby || !matches(deckValue)) await frame();
    if (!matches(deckValue)) {
      restore();
      throw Error(unavailable);
    }
  }
  function shortcut(launch: typeof joinQueue) {
    return async (deck: DeckChoice) => {
      // Recheck the account and refetch any edits before submitting a native form.
      const deckValue = await exportDeck(deck.versionId ?? deck.id);
      await writeDeck(deckValue);
      await launch(surface, () => matches(deckValue));
    };
  }
  const picker = mountPicker(host, shelf, {
    versions: async id => (await request({ type: 'deck-versions', id, owner }))?.data ?? [],
    snapshot: async id => (await request({ type: 'deck-summary', id, owner }))?.data,
    lobby,
    dismissAutoNotice: showAutoNotice
      ? () => {
          void request({ type: 'deck-notice-seen', owner }).catch(() => {});
        }
      : undefined,
    native: restore,
    privateBo3: surface.create ? shortcut(createPrivate) : undefined,
    joinQueue: surface.queue ? shortcut(joinQueue) : undefined,
    layout: layout => {
      void request({ type: 'deck-layout', layout, owner }).catch(() => {});
    },
    page: async query => {
      const result = await request({ type: 'deck-page', owner, query });
      if (result?.error === 401 || result?.error === 403) restore();
      if (!result?.data) throw Error('Could not load decks.');
      return result.data;
    },
    bracket: async id => {
      const result = await request({ type: 'deck-bracket', owner, id });
      if (result?.error === 401 || result?.error === 403) restore();
      if (!result?.data) throw Error('Could not load bracket.');
      return result.data;
    },
    tournaments: async () => {
      const result = await request({ type: 'deck-tournaments', owner });
      if (!result?.data) throw Error('Could not load tournaments.');
      return result.data;
    },
    list: async id => {
      const result = await request({ type: 'deck-list', owner, id });
      if (result?.error === 401 || result?.error === 403) restore();
      if (!result?.list) throw Error('Could not load this deck.');
      return result.list;
    },
    favorite: async (id, isFavorite) => {
      const result = await request({ type: 'deck-favorite', owner, id, isFavorite });
      if (result?.error === 401 || result?.error === 403) restore();
      if (!result?.saved) throw Error('Could not update favorites.');
    },
    apply: async (deck: DeckChoice, automatic) => {
      const deckValue = await exportDeck(deck.versionId ?? deck.id);
      await writeDeck(deckValue, automatic);
      if (automatic && !launched) return;
      if (lobby) {
        const button = importButton(root);
        if (
          !button ||
          button.disabled ||
          button.textContent?.trim() !== 'Import Deck' ||
          !matches(deckValue)
        )
          throw Error('Deck changes are unavailable. Check your lobby status.');
        button.click();
      }
      await request({
        type: 'deck-used',
        versionId: deck.versionId,
        owner,
        id: deck.id,
      }).catch(() => {});
    },
  });
  for (const { form } of fields) form?.addEventListener('submit', guard, true);
  if (sync() && !lobby) void picker.preselect();
  return {
    owner,
    restore,
    update: () => {
      if (!disposed && (!host.isConnected || !sync())) restore();
    },
    active: () => !disposed,
    teamDeck: () => {
      const deck = picker.current();
      const format = lobbyFormat(surface);
      if (!deck || !format || !submitted || !matches(submitted) || picker.showing()) return;
      const deckValue = submitted;
      return {
        owner,
        deck,
        format,
        allows: (mode: 1 | 3) => modeAllowed(surface, mode),
        create: (mode: 1 | 3, valid: () => boolean) =>
          createPrivate(
            surface,
            () =>
              valid() &&
              matches(deckValue) &&
              picker.current() === deck &&
              lobbyFormat(surface) === format &&
              !picker.showing(),
            mode,
          ),
      };
    },
  };
}

export function watchDeckForms() {
  type Mount = { surface: DeckSurface; picker?: ReturnType<typeof install> };
  const mounts = new Map<HTMLElement, Mount>();
  let pending = false;
  async function connect(mount: Mount) {
    const { surface } = mount;
    const data = await request({ type: 'decks' }).catch(() => null);
    if (mounts.get(surface.root) !== mount || !data?.shelf || !available(surface)) return;
    // A native deck entered while the account lookup was pending takes priority.
    if (!surface.lobby && surface.fields.some(({ field }) => controls(field)?.input?.value)) return;
    mount.picker = install(surface, data.owner, data.shelf, data.showAutoNotice, data.launched);
  }
  function scan() {
    pending = false;
    const next = surfaces();
    for (const [root, mount] of mounts) {
      const fresh = next.get(root);
      if (
        !fresh ||
        !available(fresh) ||
        fresh.fields.length !== mount.surface.fields.length ||
        fresh.fields.some(({ radio }, i) => radio !== mount.surface.fields[i].radio)
      ) {
        mount.picker?.restore();
        mounts.delete(root);
      } else mount.picker?.update();
    }
    if (!chrome.runtime.id) return;
    for (const [root, surface] of next) {
      if (!mounts.has(root) && available(surface)) {
        const mount = { surface };
        mounts.set(root, mount);
        void connect(mount);
      }
    }
  }
  const observer = new MutationObserver(() => {
    if (!pending) {
      pending = true;
      requestAnimationFrame(scan);
    }
  });
  observer.observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['disabled', 'hidden'],
  });
  scan();
  let refreshing = false;
  async function refresh() {
    if (document.hidden || !mounts.size || refreshing) return;
    refreshing = true;
    const data = await request({ type: 'deck-account' }).catch(() => null);
    refreshing = false;
    if (!data?.owner && data?.error !== 401 && data?.error !== 403) return;
    for (const [root, { picker }] of mounts) {
      if (picker && (!picker.active() || picker.owner === data?.owner)) continue;
      picker?.restore();
      mounts.delete(root);
    }
    if (data?.owner) scan();
  }
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);
  return (owner: string) => {
    for (const { picker, surface } of mounts.values()) {
      if (!surface.lobby && picker?.owner === owner && surface.create) return picker.teamDeck();
    }
  };
}
export type TeamDeck = NonNullable<ReturnType<ReturnType<typeof watchDeckForms>>>;
