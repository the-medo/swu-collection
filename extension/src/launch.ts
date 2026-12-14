declare const SWUBASE_ORIGIN: string;

// The app can navigate to a deck without a document reload. Only the exact
// configured origin and an actual click on that deck's action can open a tab.
if (location.origin === SWUBASE_ORIGIN) {
  document.documentElement.dataset.swubaseCompanion = 'ready';
  window.dispatchEvent(new Event('swubase:companion-ready'));
  document.addEventListener('click', async event => {
    if (!event.isTrusted || !(event.target instanceof Element) || !chrome.runtime.id) return;
    const button = event.target.closest<HTMLButtonElement>('button[data-companion-play]');
    if (!button || button.disabled) return;
    const id = button.dataset.companionPlay;
    if (
      !id ||
      !/^[a-f0-9-]{36}$/i.test(id) ||
      location.pathname.replace(/\/$/, '') !== '/decks/' + id
    )
      return;
    button.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({
        type: 'play-request',
        id,
        owner: button.dataset.owner,
      });
      if (!result?.opened) button.dispatchEvent(new Event('swubase:play-error'));
    } catch {
      button.dispatchEvent(new Event('swubase:play-error'));
    } finally {
      button.disabled = false;
    }
  });
}
export {};
