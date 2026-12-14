import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { createMiddleware } from 'hono/factory';
import { maxRecordingBytes } from '../../../shared/karabast/recording.ts';

export type UploadSizes = { uploadedBytes: number; rawBytes: number };

// The route limits the wire body first. Bound inflated data independently
// before parsing JSON, even for requests without a declared content length.
export const decodeRecording = createMiddleware<{ Variables: { recordingSizes: UploadSizes } }>(
  async (c, next) => {
    const encoding = c.req.header('Content-Encoding')?.toLowerCase() ?? 'identity';
    if (!['gzip', 'identity'].includes(encoding))
      return c.json({ message: 'Unsupported recording encoding.' }, 415);
    const bytes = Buffer.from(await c.req.raw.arrayBuffer());
    let raw: Buffer = bytes;
    if (encoding === 'gzip') {
      try {
        raw = await promisify(gunzip)(bytes, { maxOutputLength: maxRecordingBytes });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE')
          return c.json({ message: 'Recording too large.' }, 413);
        return c.json({ message: 'Invalid compressed recording.' }, 400);
      }
    }
    if (raw.length > maxRecordingBytes) return c.json({ message: 'Recording too large.' }, 413);
    c.set('recordingSizes', { uploadedBytes: bytes.length, rawBytes: raw.length });
    const headers = new Headers(c.req.raw.headers);
    headers.delete('content-encoding');
    headers.delete('content-length');
    c.req.raw = new Request(c.req.url, { method: 'POST', headers, body: raw.toString('utf8') });
    await next();
  },
);
