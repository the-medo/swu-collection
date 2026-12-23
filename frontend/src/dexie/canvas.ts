import type { CanvasDraft } from '../../../shared/types/canvas.ts';
import type { CanvasSelection } from '../../../shared/canvas/editing.ts';
import { db } from './db';

export type CanvasBackup = {
  userId: string;
  canvasId: string;
  session: string;
  updatedAt: number;
  revision: number;
  draft: CanvasDraft;
};
export type CanvasClipboard = {
  userId: string;
  updatedAt: number;
  content: CanvasSelection;
};
const week = 7 * 24 * 60 * 60 * 1000;
const clipboardAge = 30 * 60 * 1000;

export async function savedBackups(userId: string, canvasId: string) {
  await db.canvasBackups
    .where('updatedAt')
    .below(Date.now() - week)
    .delete();
  await db.canvasClipboard
    .where('updatedAt')
    .below(Date.now() - clipboardAge)
    .delete();
  const records = await db.canvasBackups
    .where('[userId+canvasId]')
    .equals([userId, canvasId])
    .reverse()
    .sortBy('updatedAt');
  // Another tab can still be editing this canvas. Ignore its temporary save.
  const locks = await navigator.locks?.query?.().catch(() => undefined);
  return records.filter(row => !locks?.held?.some(lock => lock.name === row.session));
}
export function clearCanvasBackups(userId: string, canvasId: string) {
  return db.canvasBackups.where('[userId+canvasId]').equals([userId, canvasId]).delete();
}
export async function discardBackup(backup: CanvasBackup) {
  await db.canvasBackups
    .where('session')
    .equals(backup.session)
    .and(
      current =>
        current.updatedAt === backup.updatedAt &&
        current.userId === backup.userId &&
        current.canvasId === backup.canvasId,
    )
    .delete();
}

// Anonymous previews only use memory. Signed-in editors can paste across tabs.
let temporary: CanvasClipboard | undefined;
export async function writeClipboard(
  userId: string | undefined,
  content: CanvasClipboard['content'],
) {
  const entry = { userId: userId ?? '', content, updatedAt: Date.now() };
  if (userId) await db.canvasClipboard.put(entry);
  else temporary = entry;
}
export async function readClipboard(userId: string | undefined) {
  const entry = userId ? await db.canvasClipboard.get(userId) : temporary;
  if (entry && entry.updatedAt > Date.now() - clipboardAge) return entry.content;
}
