import type { PanelView } from './panel.ts';
import { button, el, icon } from './decks/elements.ts';

// Both editors follow the same tab draft. A note belongs to a game, never to
// a sequence number. Only edits to an already uploaded game need a network PUT.
export function gameNote(refresh: () => void) {
  const input = el('textarea');
  input.maxLength = 2000;
  input.rows = 3;
  input.placeholder = 'Add a private note…';
  input.setAttribute('aria-label', 'Private game note');
  const status = el('small', 'note-status');
  status.setAttribute('role', 'status');
  const retry = button('retry', 'Retry note', () => flush(), 'Retry');
  const label = el(
    'div',
    'row note-label',
    el('span', '', icon('lock'), 'Game note'),
    status,
    retry,
  );
  const editor = el('div', 'editor', label, input);
  let current: PanelView | undefined;
  let revision = 0;
  let dirty = false;
  let timer: number | undefined;
  let sent = 0;

  function report(message: string, failed = false) {
    if (status.textContent !== message) status.textContent = message;
    retry.hidden = !failed;
    editor.classList.toggle('failed', failed);
  }
  function saved() {
    report(current?.skipped ? 'This tab only' : current?.resultId ? 'Saved' : 'Saved locally');
  }
  function flush(leaving = false) {
    clearTimeout(timer);
    timer = undefined;
    if (!current || !dirty || sent === revision) return;
    if (sent && !leaving) return;
    const { owner, gameId } = current;
    const version = revision;
    sent = version;
    void chrome.runtime
      .sendMessage({ type: 'panel-note', owner, gameId, note: input.value })
      .catch(() => null)
      .then(reply => {
        if (sent !== version) return;
        sent = 0;
        if (revision !== version) {
          if (!timer) flush();
          return;
        }
        if (!reply?.saved) {
          report('Unsaved', true);
          return;
        }
        dirty = false;
        saved();
        if (!reply.local) refresh();
      });
  }
  input.addEventListener('input', () => {
    revision++;
    dirty = true;
    clearTimeout(timer);
    // During play each edit reaches the worker before a possible final
    // board. After that, group edits even when an upload is still pending.
    if (current?.summary || current?.resultId) {
      report('Saving…');
      timer = window.setTimeout(() => flush(), 500);
    } else {
      flush(true);
    }
  });
  const leave = () => flush(true);
  input.addEventListener('blur', leave);
  window.addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) leave();
  });
  function render(view?: PanelView) {
    const changed = view?.gameId !== current?.gameId || view?.owner !== current?.owner;
    if (changed) {
      clearTimeout(timer);
      revision++;
      sent = 0;
      dirty = false;
      input.value = '';
      report('');
    }
    const previous = current;
    current = view;
    editor.hidden = !view;
    if (!view || dirty) return;
    if (input.value !== view.note) input.value = view.note;
    if (view.skipped) saved();
    else if (changed && !view.note) report('Autosaves');
    else if (view.note || previous?.note || previous?.resultId !== view.resultId) saved();
  }
  return { editor, render };
}
