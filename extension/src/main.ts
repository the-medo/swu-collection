import { teamObserver, guestHandshake, type Signal } from './team/activity.ts';
import { observer } from './capture.ts';

// Observe only inbound Engine.IO messages for the game connection. Polling
// and WebSocket upgrade share an observer. Do not retain request URLs or auth.
let observe: ReturnType<typeof observer> | undefined;
function send(value: unknown) {
  window.dispatchEvent(new CustomEvent('swubase:board', { detail: JSON.stringify(value) }));
}
let mode: 'record' | 'results' | undefined;
window.addEventListener('swubase:recording', e => {
  const next = (e as CustomEvent).detail;
  if (next === mode) return;
  mode = next === 'record' || next === 'results' ? next : undefined;
  if (!mode) {
    observe?.cancel();
    observe = undefined;
  } else if (observe) observe.setResultsOnly(mode === 'results');
  else observe = observer(send, { resultsOnly: mode === 'results', summary: send });
});
let online = false;
// A direct lobby join can receive its only handshake before the settings
// lookup completes. Retain just the confirmation, never a raw lobby packet.
const lobbyParam = () =>
  location.pathname.toLowerCase() === '/lobby'
    ? new URLSearchParams(location.search).get('lobbyId')
    : null;
let joining = lobbyParam();
let handshake: Signal['privateLobby'];
const publish = (value: Signal) =>
  window.dispatchEvent(new CustomEvent('swubase:activity', { detail: JSON.stringify(value) }));
const team = teamObserver(publish);
window.addEventListener('swubase:presence', e => {
  online = (e as CustomEvent).detail === true;
  if (!online) return;
  team.reset();
  if (joining && handshake && lobbyParam() === joining)
    publish({ playing: false, finished: false, privateLobby: handshake });
  joining = null;
  handshake = undefined;
});
function read(packet: string) {
  observe?.(packet);
  if (online) team(packet);
  else if (joining) {
    if (lobbyParam() !== joining) {
      joining = null;
      handshake = undefined;
      return;
    }
    for (const part of packet.split('\x1e'))
      if (part.startsWith('42["lobbystate",')) handshake = guestHandshake(part, joining);
  }
}
window.dispatchEvent(new Event('swubase:ready'));
function isGame(input: string | URL) {
  const url = new URL(input, location.href);
  return (
    /^\/ws\/?$/.test(url.pathname) &&
    url.searchParams.has('EIO') &&
    url.searchParams.get('spectator') !== 'true' &&
    new URLSearchParams(location.search).get('spectator') !== 'true'
  );
}
window.WebSocket = new Proxy(window.WebSocket, {
  construct(target, args, receiver) {
    const socket = Reflect.construct(target, args, receiver) as WebSocket;
    if (isGame(args[0]))
      socket.addEventListener('message', e => {
        if (typeof e.data === 'string') read(e.data);
      });
    return socket;
  },
});
XMLHttpRequest.prototype.open = new Proxy(XMLHttpRequest.prototype.open, {
  apply(target, request, args) {
    const result = Reflect.apply(target, request, args);
    if (args[0] === 'GET' && isGame(args[1]))
      request.addEventListener(
        'load',
        () => {
          if (!request.responseType || request.responseType === 'text') read(request.responseText);
        },
        { once: true },
      );
    return result;
  },
});
