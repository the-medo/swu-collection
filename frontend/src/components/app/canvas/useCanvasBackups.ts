import { useCallback, useEffect, useRef, useState } from 'react';
import { useUser } from '@/hooks/useUser';
import { toast } from '@/hooks/use-toast';
import { writeDraft } from '@/api/canvases';
import { db } from '@/dexie/db';
import { discardBackup, savedBackups, type CanvasBackup } from '@/dexie/canvas';
import type { CanvasDraft } from '../../../../../shared/types/canvas.ts';

export function useCanvasBackups(
  canvasId: string | null,
  draft: CanvasDraft,
  dirty: boolean,
  revision: number,
) {
  const userId = useUser()?.id;
  const [session] = useState(() => 'canvas-' + crypto.randomUUID());
  const [backups, setBackups] = useState<CanvasBackup[]>([]);
  const warned = useRef(false);
  const warn = useCallback(() => {
    if (warned.current) return;
    warned.current = true;
    toast({
      title: 'Local backup unavailable',
      description: 'Check that your changes have saved before leaving.',
      variant: 'destructive',
    });
  }, []);
  const discard = useCallback(async (entry: CanvasBackup) => {
    await discardBackup(entry);
    setBackups(current => current.filter(item => item !== entry));
  }, []);
  const clear = useCallback(() => db.canvasBackups.delete(session).catch(warn), [session, warn]);
  const restored = useRef<CanvasBackup | undefined>(undefined);
  useEffect(() => {
    if (!canvasId || !userId) return;
    let active = true;
    let release: () => void;
    const closed = new Promise<void>(resolve => {
      release = resolve;
    });
    void navigator.locks?.request(session, () => closed).catch(() => {});
    void savedBackups(userId, canvasId)
      .then(entries => {
        if (active) setBackups(entries.filter(entry => entry.session !== session));
      })
      .catch(warn);
    return () => {
      active = false;
      release();
    };
  }, [userId, canvasId, session, warn]);
  // One key per editor, so a save in a second tab cannot clear our draft.
  useEffect(() => {
    if (!userId || !canvasId) return;
    if (!dirty) {
      void clear();
      return;
    }
    const entry = restored.current;
    restored.current = undefined;
    void db.canvasBackups
      .put({ session, userId, canvasId, draft: writeDraft(draft), revision, updatedAt: Date.now() })
      .then(() => entry && discard(entry))
      .catch(warn);
  }, [draft, dirty, revision, userId, canvasId, session, discard, clear, warn]);
  function markRestored(backup?: CanvasBackup) {
    restored.current = backup;
  }
  return { backups, discard, clear, markRestored };
}
