// Adapt only Karabast controls the player could use directly. Quick Match and
// Create Lobby are mounted together and share a single controlled deck value.
const source = 'fieldset input[type=radio][name=deckSource][value="New Deck"]';
const submit = 'button[type=submit]';
const bo3 = 'input[type=radio][name=gamesToWinMode][value=bestOfThree]';
const privateGame = 'input[type=radio][name=lobbyVisibility][value=Private]';

export function controls(field: HTMLFieldSetElement) {
  const section = field.nextElementSibling;
  if (!(section instanceof HTMLElement)) return;
  if (/deck link|paste deck json/i.test(section.textContent ?? '')) {
    const input = section.querySelector<HTMLInputElement>('input[type=text]');
    if (!input) return;
    const checkbox = [
      section.nextElementSibling,
      section.nextElementSibling?.nextElementSibling,
    ].find(
      node =>
        node instanceof HTMLLabelElement &&
        node.querySelector('input[type=checkbox]') &&
        /save deck list|JSON format cannot be saved/i.test(node.textContent ?? ''),
    );
    return { section, input, checkbox };
  }
  if (
    section.querySelector('[role=combobox],select') ||
    /manage\s*decks/i.test(section.textContent ?? '')
  )
    return { section };
}

export function importButton(scope: HTMLElement) {
  return Array.from(scope.querySelectorAll<HTMLButtonElement>('button[type=button]')).find(b =>
    /^(Load|Import) Deck$/i.test(b.textContent?.trim() ?? ''),
  );
}

export type DeckField = {
  field: HTMLFieldSetElement;
  radio: HTMLInputElement;
  form: HTMLFormElement | null;
  panel: HTMLElement | null;
};
export type DeckSurface = {
  root: HTMLElement;
  fields: DeckField[];
  create?: HTMLFormElement;
  queue?: HTMLFormElement;
  lobby: boolean;
};

export function surfaces() {
  const groups = new Map<HTMLElement, DeckSurface>();
  for (const radio of document.querySelectorAll<HTMLInputElement>(source)) {
    const field = radio.closest('fieldset')!;
    const form = field.closest('form');
    // Automatic deck sharing belongs only on the two known home forms.
    if (form ? location.pathname !== '/' : !/^\/lobby\/?$/i.test(location.pathname)) continue;
    const panel = form?.closest<HTMLElement>('[role=tabpanel]') ?? null;
    const root = panel?.parentElement ?? form ?? field.parentElement;
    if (!root || !controls(field)) continue;
    const action = form?.querySelector<HTMLButtonElement>(submit)?.textContent?.trim();
    if (form ? !/^(Join Queue|Create Game)$/i.test(action ?? '') : !importButton(root)) continue;
    const surface: DeckSurface = groups.get(root) ?? { root, fields: [], lobby: !form };
    surface.fields.push({ field, radio, form, panel });
    if (form && /^Join Queue$/i.test(action ?? '')) surface.queue = form;
    if (
      form &&
      action === 'Create Game' &&
      form.querySelector(bo3) &&
      form.querySelector(privateGame)
    )
      surface.create = form;
    groups.set(root, surface);
  }
  return groups;
}

export function available(surface: DeckSurface) {
  if (surface.lobby && !importButton(surface.root)?.matches(':enabled')) return false;
  return surface.fields.every(({ field, radio }) => {
    const current = controls(field);
    return field.isConnected && radio.matches(':enabled') && current && !current.input?.disabled;
  });
}

export const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

export function lobbyFormat(surface: DeckSurface) {
  return surface.create?.querySelector<HTMLInputElement>('[name=format]')?.value;
}
export function modeAllowed(surface: DeckSurface, bestOf: 1 | 3) {
  return !!surface.create?.querySelector(modeSelector(bestOf) + ':enabled');
}
function modeSelector(bestOf: 1 | 3) {
  return bestOf === 3 ? bo3 : 'input[type=radio][name=gamesToWinMode][value=bestOfOne]';
}
async function showForm(
  root: HTMLElement,
  form: HTMLFormElement,
  label: 'Quick Match' | 'Create Lobby',
  unavailable: string,
) {
  const panel = form.closest<HTMLElement>('[role=tabpanel]');
  if (panel?.hidden) {
    const tab = Array.from(root.querySelectorAll<HTMLButtonElement>('button[role=tab]')).find(
      node => node.textContent?.trim() === label,
    );
    if (!tab?.matches(':enabled')) throw Error(unavailable);
    tab.click();
    await frame();
  }
  return panel;
}
export async function joinQueue(surface: DeckSurface, current: () => boolean) {
  const { queue: form, root } = surface;
  const unavailable = 'Check Karabast’s Quick Match settings before joining the queue.';
  if (!form || !current()) throw Error(unavailable);
  const panel = await showForm(root, form, 'Quick Match', unavailable);
  const button = form.querySelector<HTMLButtonElement>(submit);
  // Only the original Quick Match form may submit. Karabast owns validation
  // and any prompts for the current queue, format and account.
  if (
    !current() ||
    !root.contains(form) ||
    panel?.hidden ||
    !button?.matches(':enabled') ||
    button.form !== form ||
    !/^Join Queue$/i.test(button.textContent?.trim() ?? '')
  )
    throw Error(unavailable);
  button.click();
}
export async function createPrivate(
  surface: DeckSurface,
  current: () => boolean,
  bestOf: 1 | 3 = 3,
) {
  const mode = modeSelector(bestOf);
  const { create: form, root } = surface;
  const unavailable =
    'Could not verify a private Bo' + bestOf + '. Check Karabast’s Create Lobby settings.';
  if (!form || !current()) throw Error(unavailable);
  if (!modeAllowed(surface, bestOf))
    throw Error('Karabast requires you to log in and choose a supported format.');
  const panel = await showForm(root, form, 'Create Lobby', unavailable);
  for (const selector of [privateGame, mode]) {
    const radio = form.querySelector<HTMLInputElement>(selector);
    if (!current() || panel?.hidden || !radio?.matches(':enabled')) throw Error(unavailable);
    if (!radio.checked) {
      radio.click();
      await frame();
    }
  }
  const button = form.querySelector<HTMLButtonElement>(submit);
  // Check the post-render values on the creation form itself. Never fall
  // through to a public game, the wrong series, or the matchmaking submit button.
  if (
    !current() ||
    !root.contains(form) ||
    panel?.hidden ||
    !form.querySelector(privateGame + ':enabled:checked') ||
    !form.querySelector(mode + ':enabled:checked') ||
    !button?.matches(':enabled') ||
    button.textContent?.trim() !== 'Create Game'
  )
    throw Error(unavailable);
  button.click();
}
