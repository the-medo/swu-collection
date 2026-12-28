import { endianness } from 'node:os';
import type { Position } from './encode.ts';
import layout from './layout.json';

// SWU1. Contiguous little-endian arrays, with the byte matrix last so
// readers never need unaligned float views. No per-card IDs or host handles.
const MAGIC = 0x31555753;
if (endianness() !== 'LE') throw new Error('SWU1 requires a little-endian host');
const bytes = (a: ArrayBufferView) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

export function pack(p: Position) {
  return Buffer.concat([
    bytes(new Uint32Array([MAGIC, p.n, p.a, p.width])),
    bytes(p.entities),
    bytes(p.actions),
    bytes(p.links),
    bytes(p.picks),
    bytes(p.relations),
    Buffer.alloc((-p.n * p.n) & 3),
  ]);
}

export function* unpack(data: Buffer): Generator<Position> {
  if (data.byteOffset % 4) data = Buffer.from(data);
  const buffer = data.buffer;
  let i = data.byteOffset;
  const end = i + data.byteLength;
  while (i < end) {
    if (i + 16 > end) throw new Error('Short position header');
    const [magic, n, a, width] = new Uint32Array(buffer, i, 4) as unknown as [
      number,
      number,
      number,
      number,
    ];
    i += 16;
    if (
      magic !== MAGIC ||
      !n ||
      !a ||
      ![layout.live + layout.ast, layout.live + layout.ast + layout.text].includes(width) ||
      i + 4 * (n * width + a * (layout.action + 2 + n)) + Math.ceil((n * n) / 4) * 4 > end
    )
      throw new Error('Invalid SWU1 position');
    const floats = (count: number) => {
      const f = new Float32Array(buffer, i, count);
      i += 4 * count;
      return f;
    };
    const entities = floats(n * width),
      actions = floats(a * layout.action);
    const links = new Int32Array(buffer, i, a * 2);
    i += 8 * a;
    const picks = floats(n * a);
    const relations = new Uint8Array(buffer, i, n * n);
    i += Math.ceil((n * n) / 4) * 4;
    yield { n, a, width, entities, relations, actions, links, picks };
  }
}
