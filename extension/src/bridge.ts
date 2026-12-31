// Treat page events as untrusted. Share only the capture mode with the page.
let mode: 'record' | 'results' | undefined;
function publish() {
  window.dispatchEvent(new CustomEvent('swubase:recording', { detail: mode }));
}
async function refresh() {
  const { owner, resultsOnly } = await chrome.storage.local.get(['owner', 'resultsOnly']);
  mode = owner ? (resultsOnly ? 'results' : 'record') : undefined;
  publish();
  if (owner === undefined)
    await chrome.runtime.sendMessage({ type: 'capture-init' }).catch(() => {});
}
window.addEventListener('swubase:ready', publish);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.owner || changes.resultsOnly)) void refresh();
});
void refresh();
// A first-time user can sign in in another tab without reopening the popup.
window.addEventListener('focus', () => {
  if (!mode && chrome.runtime.id) void refresh();
});
window.addEventListener('swubase:board', event => {
  if (!mode || !chrome.runtime.id) return;
  const raw = (event as CustomEvent).detail;
  if (typeof raw !== 'string' || raw.length > 200_000) return;
  void chrome.runtime.sendMessage({ type: 'observation', raw, mode }).catch(() => {});
});
