import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker, useNavigate } from '@tanstack/react-router';
import { useStore } from '@tanstack/react-store';
import { useCanvasActions } from '@/api/canvases';
import { useCardList } from '@/api/lists/useCardList';
import { toast } from '@/hooks/use-toast';
import type { CanvasObject, CanvasPage, CanvasGroup } from '../../../../../shared/types/canvas.ts';
import { defaultLayout, visiblePages, isPresentation } from '../../../../../shared/types/canvas.ts';
import {
  newCard,
  newLabel,
  faceSize,
  removeObjects,
  duplicateSelection,
  copySelection,
  pasteSelection,
  headerBox,
  changesLockedObjects,
} from '../../../../../shared/canvas/editing.ts';
import {
  detachMissingTargets,
  scaleSelection,
  transform,
  visible,
  type Point,
} from '../../../../../shared/canvas/geometry.ts';
import { copyPage } from '../../../../../shared/canvas/copy.ts';
import { newSlide } from '../../../../../shared/canvas/slides.ts';
import {
  arrange,
  cardSlots,
  sortCards,
  type Layout,
  type CardSort,
} from '../../../../../shared/canvas/layout.ts';
import { createEditor, type EditorDocument } from './editorStore';
import { useWorkspace } from './useWorkspace';
import { useLiveShare } from './useLiveShare';
import { useCanvasBackups } from './useCanvasBackups';
import { useUser } from '@/hooks/useUser';
import { readClipboard, writeClipboard } from '@/dexie/canvas';
import type { CardList } from '../../../../../lib/swu-resources/types.ts';

const emptyCatalog: CardList = {};

export type Tool = 'select' | 'pan' | 'arrow' | 'highlight';
export type Editor = ReturnType<typeof useEditor>;
export function useEditor(record: EditorDocument, signedIn: boolean) {
  const preferences = useWorkspace();
  const userId = useUser()?.id;
  const [editor] = useState(() => createEditor(record));
  // TanStack compares this slice shallowly. Panning should only redraw the stage.
  const state = useStore(editor.store, s => ({
    activeId: s.activeId,
    draft: s.draft,
    selected: s.selected,
    saved: s.saved,
    saving: s.saving,
    revision: s.revision,
    conflict: s.conflict,
    error: s.error,
    past: s.past,
    future: s.future,
  }));
  const { selected, draft } = state,
    pages = useMemo(() => visiblePages(draft.document), [draft.document]),
    index = pages.findIndex(page => page.id === state.activeId),
    page = pages[index];
  const [tool, setTool] = useState<Tool>('select');
  const [multi, setMulti] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [temporary, setTemporary] = useState<{ ids: string[]; layout: Layout }>();
  const selectionLayout = temporary?.ids === selected ? temporary.layout : undefined;
  const layout = selectionLayout ?? defaultLayout;
  const { data, isFetching: fetchingCards, refetch: reloadCards } = useCardList();
  const catalog = data?.cards ?? emptyCatalog;
  const objects = page.objects.filter(o => selected.includes(o.id));
  const single = objects.length === 1 ? objects[0] : undefined;
  const cards = objects.filter(o => o.kind === 'card');
  const onlyCards = cards.length > 0 && cards.length === objects.length;
  const group = page.groups.find(
    g => g.members.length === selected.length && g.members.every(id => selected.includes(id)),
  );
  const {
    save: { mutateAsync: save },
    create,
  } = useCanvasActions();
  const navigate = useNavigate();
  const { id } = record;
  const sharing = useLiveShare(id, state.saved, state.revision, catalog);
  const liveDeck =
    sharing.active.data?.scope === 'presentation' && sharing.active.data.liveRevision !== null;
  const liveSlide = sharing.active.data?.liveRevision != null ? sharing.active.data.pageId : null;
  const { publish } = sharing;
  const flush = useCallback(
    (immediate = true) => {
      if (id === null) return Promise.resolve(false);
      return editor
        .flush((draft, revision) => save({ id, draft, revision }))
        .then(async ok => {
          if (ok && immediate) await publish(editor.store.state.saved, editor.store.state.revision);
          return ok;
        });
    },
    [editor, id, save, publish],
  );
  const dirty = state.saved !== draft;
  const recovery = useCanvasBackups(id, draft, dirty, state.revision);
  useEffect(() => {
    if (id === null || !dirty || state.error || state.saving) return;
    const timer = setTimeout(() => void flush(false), 700);
    return () => clearTimeout(timer);
  }, [id, dirty, draft, state.error, state.saving, flush]);
  useEffect(() => {
    const current = editor.store.state;
    if (
      record.id !== null &&
      !current.saving &&
      current.saved === current.draft &&
      record.revision > current.revision
    )
      editor.reset(record);
  }, [record, editor]);
  const allowLeave = useRef(false);
  useBlocker({
    enableBeforeUnload:
      (dirty && (id !== null || signedIn)) ||
      state.saving ||
      (sharing.pending && !sharing.failed && !sharing.waitingForCards),
    shouldBlockFn: async () => {
      if (allowLeave.current) return false;
      const s = editor.store.state;
      if (!s.saving && s.saved === s.draft && !sharing.pending) return false;
      if (id === null) return signedIn && !window.confirm('Discard your preview edits?');
      if (await flush()) return false;
      if (!window.confirm('Discard unsaved changes and leave this canvas?')) return true;
      await recovery.clear();
      return false;
    },
  });
  const saveCopy = (onSnapshot?: (id: string) => void) =>
    create.mutate(
      {
        draft: {
          title: draft.title,
          document: { ...draft.document, pages: draft.document.pages.map(copyPage) },
        },
        source: id === null ? undefined : { id, revision: state.revision },
      },
      {
        onSuccess: result => {
          if (
            draft.document.pages.some(
              (page, i) => page.background.imageId && !result.document.pages[i]?.background.imageId,
            )
          )
            toast({ title: 'Copy saved without a background image that is no longer available.' });
          if (editor.store.state.draft !== draft) {
            if (onSnapshot) return onSnapshot(result.id);
            toast({ title: 'Copy saved. Your latest changes are still in this tab.' });
            return;
          }
          allowLeave.current = true;
          void recovery.clear();
          void navigate({ to: '/canvas/$canvasId', params: { canvasId: result.id } });
        },
        onError: e => toast({ title: e.message, variant: 'destructive' }),
      },
    );
  const select = (ids: string[], slideId = page.id) => {
    editor.activate(slideId, ids);
    setEditing(undefined);
  };
  function goToSlide(i: number) {
    if (!pages[i]) return;
    editor.activate(pages[i].id, [], true);
    setTool('select');
    setEditing(undefined);
    setDrawer(false);
  }
  function changeType(type: 'classic' | 'presentation') {
    if (isPresentation(draft.document) === (type === 'presentation')) return;
    if (
      type === 'classic' &&
      (liveDeck || (liveSlide && pages[0].id !== liveSlide)) &&
      !window.confirm(
        liveDeck
          ? 'Switching to Classic revokes the live slideshow link. Keep only the first slide visible?'
          : 'Classic canvas hides the shared slide and removes its live link. Keep only the first slide visible?',
      )
    )
      return;
    try {
      editor.commit({ ...draft, document: { ...draft.document, type } }, [], '', pages[0].id, true);
    } catch (error) {
      toast({ title: (error as Error).message, variant: 'destructive' });
      return;
    }
    setEditing(undefined);
    setTool('select');
  }
  function history(redo = false) {
    const stack = redo ? state.future : state.past;
    const target = stack[stack.length - 1];
    if (
      liveDeck &&
      target &&
      !isPresentation(target.draft.document) &&
      !window.confirm('This edit revokes the live slideshow link. Continue?')
    )
      return;
    if (
      liveSlide &&
      target &&
      pages.some(p => p.id === liveSlide) &&
      !visiblePages(target.draft.document).some(p => p.id === liveSlide) &&
      !window.confirm('This edit removes the shared slide and revokes its live link. Continue?')
    )
      return;
    editor.history(redo);
  }
  function setBackground(
    background: CanvasPage['background'],
    all = false,
    image?: string,
    key = '',
  ) {
    const current = editor.store.state;
    // A file can finish decoding after the user has switched slides.
    if (
      current.activeId !== page.id ||
      (image &&
        current.draft.document.pages.find(p => p.id === page.id)?.background !== page.background)
    )
      return;
    const doc = current.draft.document;
    const images =
      image && background.imageId ? { ...doc.images, [background.imageId]: image } : doc.images;
    const next = doc.pages.map(p =>
      p.id === page.id || (all && isPresentation(doc)) ? { ...p, background } : p,
    );
    try {
      editor.commit(
        { ...current.draft, document: { ...doc, images, pages: next } },
        current.selected,
        key,
      );
      if (all) toast({ title: 'Background applied to all slides.', duration: 1800 });
    } catch (error) {
      toast({ title: (error as Error).message, variant: 'destructive' });
    }
  }
  function setSlides(next: CanvasPage[], i: number, ids: string[] = [], focus = true) {
    try {
      editor.setSlides(next, i, ids, focus);
      setEditing(undefined);
      if (focus) {
        setTool('select');
        setDrawer(false);
      }
      return true;
    } catch (error) {
      toast({ title: (error as Error).message, variant: 'destructive' });
      return false;
    }
  }
  function addSlide(duplicate = false) {
    const next = [...pages];
    next.splice(index + 1, 0, duplicate ? copyPage(page) : newSlide(page));
    setSlides(next, index + 1);
  }
  function moveSlide(direction: -1 | 1) {
    if (!pages[index + direction]) return;
    const next = [...pages];
    next.splice(index, 1);
    next.splice(index + direction, 0, page);
    setSlides(next, index + direction);
  }
  function deleteSlide() {
    const warning = liveSlide === page.id ? ' This also removes its live link.' : '';
    if (
      pages.length === 1 ||
      !window.confirm(`Delete slide ${index + 1} and its objects?${warning}`)
    )
      return;
    setSlides(
      pages.filter(p => p !== page),
      Math.min(index, pages.length - 2),
    );
  }
  const locked = objects.some(o => o.locked);
  function toggleLock() {
    if (!objects.length) return;
    const updated = page.objects.map(o =>
      selected.includes(o.id) ? { ...o, locked: !locked } : o,
    );
    try {
      editor.setPage({ ...page, objects: updated });
      setEditing(undefined);
    } catch (error) {
      toast({ title: (error as Error).message, variant: 'destructive' });
    }
  }
  function setPage(next: CanvasPage, ids?: string[], key?: string) {
    try {
      const resolved = detachMissingTargets(page, next);
      const before = editor.store.state.draft.document.pages.find(p => p.id === next.id);
      if (before && changesLockedObjects(before, resolved)) {
        throw Error('Unlock the object before editing it.');
      }
      editor.setPage(resolved, ids, key);
    } catch (error) {
      toast({ title: (error as Error).message, variant: 'destructive' });
    }
  }
  function change(fn: (o: CanvasObject) => CanvasObject, key?: string, ids = selected) {
    setPage(
      { ...page, objects: page.objects.map(o => (ids.includes(o.id) ? fn(o) : o)) },
      undefined,
      key,
    );
  }
  function editText(id: string, value: string) {
    change(
      o =>
        o.kind === 'headline'
          ? { ...o, mode: 'custom', text: value }
          : 'text' in o
            ? { ...o, text: value }
            : o,
      'text-' + id,
      [id],
    );
  }
  function insert(o: CanvasObject) {
    setPage({ ...page, objects: [...page.objects, o] }, [o.id]);
    setTool('select');
    setDrawer(false);
    setEditing('text' in o ? o.id : undefined);
  }
  function addCard(cardId: string, variantId: string) {
    insert(newCard(page, cardId, variantId, catalog));
  }
  function addShape(kind: 'title' | 'text' | 'note') {
    insert(newLabel(page, kind));
  }
  function updateGroup(partial: Partial<CanvasGroup>, key?: string, groupId = group?.id) {
    // A rename can pass through an empty string. Restore anchors from the
    // start of this edit only when the user types a replacement.
    const { mergeKey, past } = editor.store.state;
    const original =
      key && key === mergeKey && partial.header && !group?.header
        ? past[past.length - 1]?.draft.document.pages[index]
        : undefined;
    const base = original?.id === page.id ? original : page;
    setPage(
      { ...base, groups: base.groups.map(g => (g.id === groupId ? { ...g, ...partial } : g)) },
      undefined,
      key,
    );
  }
  const canGroup =
    onlyCards &&
    cards.length > 1 &&
    !page.groups.some(g => g.members.some(id => selected.includes(id)));
  const orderedIds = () => cardSlots(page, selected, selectionLayout?.layout).slots.map(o => o.id);
  function toggleGroup() {
    if (group) {
      setPage({
        ...page,
        groups: page.groups.filter(g => g !== group),
        objects:
          group.header || group.showTotal
            ? [...page.objects, headerBox(page, group)]
            : page.objects,
      });
    } else if (canGroup) {
      setPage({
        ...page,
        groups: [
          ...page.groups,
          {
            ...layout,
            id: crypto.randomUUID(),
            members: orderedIds(),
            header: '',
            showTotal: false,
          },
        ],
      });
    }
  }
  function arrangeCards(options: Layout, mergeKey?: string, base = page) {
    setTemporary({ ids: selected, layout: options });
    const next = arrange(base, orderedIds(), options);
    if (next !== page) setPage(next, undefined, mergeKey);
    return next;
  }
  function sortSelection(by: CardSort) {
    const next = sortCards(page, selected, catalog, by, selectionLayout?.layout);
    if (next !== page) setPage(next);
  }
  async function copy() {
    if (!objects.length) return;
    try {
      await writeClipboard(userId, copySelection(page, selected, draft.title));
      toast({
        title: objects.length === 1 ? 'Object copied' : objects.length + ' objects copied',
        duration: 1400,
      });
    } catch {
      toast({ title: 'Could not copy selection.', variant: 'destructive' });
    }
  }
  async function paste(position?: Point) {
    try {
      const content = await readClipboard(userId);
      if (!content) {
        toast({ title: 'Copy some objects from a canvas first.' });
        return;
      }
      const current = editor.store.state;
      if (current.activeId !== page.id || current.draft !== draft) return;
      const result = pasteSelection(page, content, position);
      setPage(result.page, result.selected);
      setTool('select');
      setEditing(undefined);
    } catch (err) {
      toast({ title: (err as Error).message, variant: 'destructive' });
    }
  }
  function duplicate() {
    const result = duplicateSelection(page, selected, draft.title);
    setPage(result.page, result.selected);
  }
  function remove() {
    setPage(removeObjects(page, selected), []);
    setEditing(undefined);
  }
  function stack(front: boolean) {
    const rest = page.objects.filter(o => !selected.includes(o.id));
    setPage({ ...page, objects: front ? [...rest, ...objects] : [...objects, ...rest] });
  }
  function flipOrReplace(replacement?: { cardId: string; variantId: string }) {
    const next = {
      ...page,
      objects: page.objects.map((o): CanvasObject => {
        if (o.kind !== 'card' || o.id !== single?.id) return o;
        const keepBack =
          replacement &&
          replacement.cardId === o.cardId &&
          o.face === 'back' &&
          catalog[replacement.cardId]?.variants[replacement.variantId]?.image.back;
        const changed: typeof o = {
          ...o,
          ...replacement,
          cardPoolNumber:
            replacement && replacement.cardId !== o.cardId ? undefined : o.cardPoolNumber,
          face: (!replacement && o.face === 'front') || keepBack ? 'back' : 'front',
        };
        return { ...changed, ...faceSize(changed, catalog) };
      }),
    };
    setPage(transform(next, selected, { x: 0, y: 0 }));
  }
  return {
    ...preferences,
    recovery,
    locked,
    toggleLock,
    state,
    editor,
    draft,
    page,
    pages,
    sharing,
    fetchingCards,
    reloadCards,
    livePageNumber: pages.findIndex(p => p.id === liveSlide) + 1,
    index,
    goToSlide,
    presentation: isPresentation(draft.document),
    changeType,
    history,
    setBackground,
    setSlides,
    addSlide,
    moveSlide,
    deleteSlide,
    selected,
    objects,
    single,
    cards,
    onlyCards,
    group,
    canGroup,
    catalog,
    dirty,
    flush,
    saveCopy,
    copying: create.isPending,
    copyPaused: create.isPaused,
    tool,
    setTool,
    multi,
    setMulti,
    drawer,
    setDrawer,
    editing,
    setEditing,
    layout: group ? { layout: group.layout, gap: group.gap, spread: group.spread } : layout,
    select,
    setPage,
    change,
    editText,
    insert,
    addCard,
    addShape,
    updateGroup,
    toggleGroup,
    arrangeCards,
    sortSelection,
    duplicate,
    copy,
    paste,
    remove,
    stack,
    flipOrReplace,
    selectAll: () => select(page.objects.filter(o => visible(o) && !o.locked).map(o => o.id)),
    scale: (factor: number) => setPage(scaleSelection(page, selected, factor)),
    nudge: (x: number, y: number) => setPage(transform(page, selected, { x, y })),
  };
}
