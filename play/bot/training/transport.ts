// Keep HTTP off the synchronous engine stack. A failed request wakes the
// decision thread with an explicit error. Never switch policies on failure.
import { parentPort } from 'node:worker_threads';
type Job = { body: Uint8Array; response: SharedArrayBuffer; port: number; pin: string };
parentPort!.on('message', async ({ body, response, port, pin }: Job) => {
  const status = new Int32Array(response, 0, 1);
  let code = -1;
  try {
    const signal = AbortSignal.timeout(24000);
    const send = () =>
      fetch('http://127.0.0.1:' + port + '/eval', {
        method: 'POST',
        body: Buffer.from(body),
        headers: { 'X-Checkpoint': pin },
        redirect: 'error',
        signal,
      });
    // At most one retry within the original deadline, on the same weights
    // and request bytes. A malformed response or wrong checkpoint is fatal.
    let res = await send().catch(() => undefined);
    if (!res || res.status === 503) {
      await res?.body?.cancel();
      res = await send();
    }
    if (!res.ok) code = -res.status;
    else {
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length !== response.byteLength - 4) throw new Error('Bad actor reply');
      new Uint8Array(response, 4).set(bytes);
      code = 1;
    }
  } catch {
    code = -1;
  } finally {
    Atomics.store(status, 0, code);
    Atomics.notify(status, 0);
  }
});
