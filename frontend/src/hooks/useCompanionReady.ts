import { useSyncExternalStore } from 'react';

function subscribe(onReady: () => void) {
  window.addEventListener('swubase:companion-ready', onReady);
  return () => window.removeEventListener('swubase:companion-ready', onReady);
}

const ready = () => document.documentElement.dataset.swubaseCompanion === 'ready';

export function useCompanionReady() {
  return useSyncExternalStore(subscribe, ready);
}
