import { observer } from './capture.ts';

// Observe only inbound Engine.IO messages for the game connection. Polling
// and WebSocket upgrade share an observer. Do not retain request URLs or auth.
let enabled = false;
window.addEventListener('swubase:recording', e => {
  enabled = (e as CustomEvent).detail === true;
});
window.dispatchEvent(new Event('swubase:ready'));
const observe = observer(value =>
  window.dispatchEvent(
    new CustomEvent('swubase:board', {
      detail: JSON.stringify(value),
    }),
  ),
);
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
        if (enabled && typeof e.data === 'string') observe(e.data);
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
          if (enabled && (!request.responseType || request.responseType === 'text'))
            observe(request.responseText);
        },
        { once: true },
      );
    return result;
  },
});
