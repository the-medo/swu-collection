import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import type { Database } from '../server/lib/creators/types.ts';
import { inputHash, type ArticleActor } from './articles/receipts.ts';
import { ToolFailure } from './tools/results.ts';

export const sha256 = (value: string | Buffer) =>
  'sha256-' + createHash('sha256').update(value).digest('hex');
export const versionId = z.string().regex(/^sha256-[a-f0-9]{64}$/);
export const logicalId = z.string().trim().min(1).max(256);
export const pagination = {
  limit: z.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(500).optional(),
};
export const snapshot = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

export function readSnapshot<T>(database: Database, work: (tx: Database) => Promise<T>) {
  return database.transaction(async tx => {
    await tx.execute(sql`set local statement_timeout = '8s'`);
    return work(tx);
  }, snapshot);
}

export function accountKey(actor: ArticleActor, resource: string) {
  const identity = [
    'workspace-v1',
    resource,
    actor.userId,
    actor.clientId,
    [...actor.scopes].sort(),
  ];
  // Private game and match keys rotate with the service secret. Partition the
  // local project the same way so old and new monthly exports cannot mix.
  const key = signingKey();
  return typeof key === 'string'
    ? inputHash(signature('workspace-v1', identity, key))
    : inputHash(identity);
}

// Replicas can share a key. On an unconfigured single process, a restart expires
// outstanding cursors. A cursor only selects a position, never authorizes a read.
const ephemeralKey = randomBytes(32);
export function signingKey() {
  const configured = process.env.MCP_OPERATIONS_SECRET;
  return configured && configured.length >= 32 ? configured : ephemeralKey;
}
export function signature(purpose: string, value: unknown, key = signingKey()) {
  return createHmac('sha256', key)
    .update(purpose + '\n' + inputHash(value))
    .digest('base64url');
}
export function matches(a: string, b: string) {
  const left = Buffer.from(a),
    right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function pager(actor: ArticleActor, binding: unknown, cursor?: string) {
  const audience = inputHash([actor.userId, actor.clientId, [...actor.scopes].sort(), binding]);
  const sign = (offset: number, expires: number) =>
    signature('cursor-v1', [audience, offset, expires]);
  let offset = 0;
  if (cursor) {
    const [position, expiration, mac, other] = cursor.split('.');
    offset = Number(position);
    const expires = Number(expiration);
    if (
      !mac ||
      other !== undefined ||
      !Number.isSafeInteger(offset) ||
      offset < 1 ||
      !Number.isSafeInteger(expires) ||
      expires < Date.now() ||
      !matches(mac, sign(offset, expires))
    )
      throw new ToolFailure(
        'Cursor expired or this selection changed. Restart from its first page.',
        409,
      );
  }
  return {
    offset,
    next(size: number, hasMore: boolean) {
      if (!hasMore) return null;
      const next = offset + size,
        expires = Date.now() + 30 * 60_000;
      return `${next}.${expires}.${sign(next, expires)}`;
    },
  };
}

export function pageRows<T>(rows: readonly T[], limit: number, position: ReturnType<typeof pager>) {
  const items: T[] = [];
  let bytes = 0;
  for (const row of rows.slice(position.offset, position.offset + limit)) {
    const size = Buffer.byteLength(JSON.stringify(row)) + 1;
    if (bytes + size > 480_000) {
      if (!items.length) throw new ToolFailure('One record exceeds the supported page size.', 413);
      break;
    }
    bytes += size;
    items.push(row);
  }
  return {
    items,
    total: rows.length,
    nextCursor: position.next(items.length, position.offset + items.length < rows.length),
  };
}

export function previewId(purpose: string, actor: ArticleActor, payload: unknown) {
  const expires = Date.now() + 15 * 60_000;
  return expires + '.' + signature(purpose, [actor.userId, actor.clientId, expires, payload]);
}

export function verifyPreview(
  purpose: string,
  actor: ArticleActor,
  payload: unknown,
  token: string,
) {
  const [expires, mac, other] = token.split('.');
  const time = Number(expires);
  if (
    !mac ||
    other !== undefined ||
    !Number.isSafeInteger(time) ||
    time < Date.now() ||
    !matches(mac, signature(purpose, [actor.userId, actor.clientId, time, payload]))
  )
    throw new ToolFailure(
      'Preview expired or details changed. Review a new preview before applying.',
      409,
    );
}
