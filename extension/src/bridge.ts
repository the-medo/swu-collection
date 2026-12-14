// Treat page events as untrusted. Only share the on/off switch with the page.
let enabled = false;
function publish() {
  window.dispatchEvent(new CustomEvent('swubase:recording', { detail: enabled }));
}
window.addEventListener('swubase:ready', publish);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.owner) {
    enabled = !!changes.owner.newValue;
    publish();
  }
});
void chrome.storage.local.get('owner').then(data => {
  enabled = !!data.owner;
  publish();
});
window.addEventListener('swubase:board', event => {
  if (!enabled || !chrome.runtime.id) return;
  const raw = (event as CustomEvent).detail;
  if (typeof raw !== 'string' || raw.length > 200_000) return;
  void chrome.runtime.sendMessage({ type: 'observation', raw }).catch(() => {});
});
