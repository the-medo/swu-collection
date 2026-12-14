import { gameDialog } from './dialog.ts';
import type { MatchView } from './panel.ts';

// Keep private inputs and summaries in an extension-origin document. Only
// sizes cross the page boundary. Karabast owns the chat and every game action.
export function watchGamePanels() {
  const extensionOrigin = chrome.runtime.getURL('').slice(0, -1);
  let onBoard = false;
  function leave() {
    if (onBoard && chrome.runtime.id)
      void chrome.runtime.sendMessage({ type: 'board-left' }).catch(() => {});
    onBoard = false;
  }
  window.addEventListener('pagehide', leave);
  type Mode = 'chat' | 'live' | 'end';
  let dialog: ReturnType<typeof gameDialog>;
  let match: MatchView | undefined;
  const frames = new Map<'chat' | 'dialog', HTMLIFrameElement>();
  function reset() {
    dialog?.dispose();
    dialog = undefined;
    match = undefined;
  }
  function mount(mode: Mode, parent: HTMLElement | null, after?: Element) {
    const key = mode === 'chat' ? 'chat' : 'dialog';
    const current = frames.get(key);
    if (
      current &&
      current.parentElement === parent &&
      current.isConnected &&
      current.dataset.mode === mode
    )
      return;
    if (!current && !parent) return;
    if (key === 'dialog') reset();
    current?.remove();
    frames.delete(key);
    if (!parent) return;
    const frame = document.createElement('iframe');
    frame.title = mode === 'chat' ? 'SWUBASE recording' : 'SWUBASE game summary';
    frame.dataset.mode = mode;
    frame.src = chrome.runtime.getURL('game.html') + '?mode=' + mode;
    frame.style.cssText = 'display:block;width:100%;height:0;border:0;flex:none;color-scheme:dark';
    if (key === 'dialog') frame.className = 'swb-summary';
    frames.set(key, frame);
    if (after) after.after(frame);
    else parent.prepend(frame);
  }
  window.addEventListener('message', async event => {
    if (event.origin !== extensionOrigin || event.data?.type !== 'swubase:height') return;
    const height = event.data.height;
    if (!Number.isFinite(height) || height < 0 || height > 650) return;
    for (const [key, frame] of frames) {
      if (event.source !== frame.contentWindow) continue;
      frame.style.height = Math.ceil(height) + 'px';
      if (key !== 'dialog') continue;
      if (!height) {
        reset();
        return;
      }
      const next = await chrome.runtime.sendMessage({ type: 'match-view' }).catch(() => null);
      if (frame !== frames.get(key) || !frame.offsetHeight || !next?.match) return;
      match = next;
      schedule();
    }
  });
  let scheduled = false;
  function schedule() {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(scan);
    }
  }
  function scan() {
    scheduled = false;
    const playing =
      !!chrome.runtime.id &&
      location.pathname.toLowerCase().replace(/\/$/, '') === '/gameboard' &&
      new URLSearchParams(location.search).get('spectator') !== 'true';
    if (!playing && onBoard) leave();
    onBoard = playing;
    const header = playing
      ? document
          .querySelector(
            '.MuiDrawer-paper button[aria-label="game menu"],.MuiDrawer-paper button[aria-label="Leave game"]',
          )
          ?.closest('.MuiDrawer-paper > *')
      : null;
    mount('chat', header?.parentElement ?? null, header ?? undefined);
    const panel = playing
      ? document.querySelector<HTMLElement>(
          '[role=tabpanel][id="vertical-tabpanel-0"]:not([hidden])',
        )
      : null;
    const labels = [...(panel?.querySelectorAll('button') ?? [])].map(b => b.textContent.trim());
    const live = labels.some(text => /^concede game$/i.test(text));
    const ended = labels.some(text =>
      /^(return home|ready for next game|concede bo3 set|waiting for opponent|requeue)/i.test(text),
    );
    mount(live ? 'live' : 'end', live || ended ? panel : null);
    const frame = frames.get('dialog');
    if (!frame || !panel || !match) return;
    if (panel.clientWidth < 600) {
      dialog?.dispose();
      dialog = undefined;
      return;
    }
    if (dialog?.valid(match)) return;
    dialog?.dispose();
    dialog = gameDialog(panel, frame, match);
  }
  window.addEventListener('resize', schedule);
  new MutationObserver(schedule).observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['hidden'],
  });
  scan();
}
