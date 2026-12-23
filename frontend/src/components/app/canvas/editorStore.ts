import { Store } from '@tanstack/react-store';
import { fitCamera, type Camera } from './useTouchNavigation.ts';
import {
  canvasObjectLimit,
  canvasSlideLimit,
  visiblePages,
  canvasRequestLimit,
  type CanvasRecord,
  type CanvasPage,
  type CanvasDraft,
} from '../../../../../shared/types/canvas.ts';

function draftOf({ title, document }: CanvasDraft): CanvasDraft {
  return { title, document };
}
// Only saved canvases have a record ID for autosave.
export type EditorDocument = CanvasRecord | (CanvasDraft & { id: null; revision: 0 });
type HistoryEntry = { draft: CanvasDraft; activeId: string };
const entry = ({ draft, activeId }: HistoryEntry) => ({ draft, activeId });

function initial(record: EditorDocument) {
  const draft = draftOf(record);
  return {
    draft,
    saved: draft,
    activeId: draft.document.pages[0].id,
    camera: fitCamera,
    revision: record.revision,
    past: [] as HistoryEntry[],
    future: [] as HistoryEntry[],
    selected: [] as string[],
    mergeKey: '',
    saving: false,
    error: '',
    conflict: false,
  };
}
export function createEditor(record: EditorDocument) {
  const store = new Store(initial(record));
  let pending: Promise<boolean> | undefined;
  function commit(
    draft: CanvasDraft,
    selected = store.state.selected,
    mergeKey = '',
    activeId = store.state.activeId,
    focus = false,
  ) {
    const previous = store.state;
    const pages = draft.document.pages;
    if (!pages.length || pages.length > canvasSlideLimit)
      throw Error('A canvas can contain 1 to ' + canvasSlideLimit + ' slides.');
    if (pages.some(p => p.objects.length > canvasObjectLimit))
      throw Error('A slide can contain up to ' + canvasObjectLimit + ' objects.');
    if (draft.document !== previous.draft.document) {
      const { images, ...layout } = draft.document;
      if (images) {
        const used = new Set(pages.map(p => p.background.imageId));
        const retained = Object.entries(images).filter(([id]) => used.has(id));
        if (retained.length !== Object.keys(images).length)
          draft = {
            ...draft,
            document: retained.length
              ? { ...layout, images: Object.fromEntries(retained) }
              : layout,
          };
      }
      if (new TextEncoder().encode(JSON.stringify(layout)).length > canvasRequestLimit - 2000)
        throw Error('Canvas is full. Remove some objects before adding more.');
    }
    if (!visiblePages(draft.document).some(p => p.id === activeId)) activeId = pages[0].id;
    const combine = mergeKey && previous.mergeKey === mergeKey;
    store.setState(s => ({
      ...s,
      draft,
      activeId,
      camera: focus ? fitCamera : s.camera,
      selected,
      mergeKey,
      past: combine ? s.past : [...s.past.slice(-49), entry(s)],
      future: [],
      error: s.conflict ? s.error : '',
    }));
  }
  function history(redo = false) {
    store.setState(s => {
      const from = redo ? s.future : s.past,
        to = redo ? s.past : s.future;
      if (!from.length) return s;
      const { draft, activeId } = from[from.length - 1];
      const next = from.slice(0, -1),
        other = [...to, entry(s)];
      const index = draft.document.pages.findIndex(p => p.id === activeId);
      return {
        ...s,
        draft,
        activeId,
        camera:
          s.activeId !== activeId || s.draft.document.pages[index]?.id !== activeId
            ? fitCamera
            : s.camera,
        past: redo ? other : next,
        future: redo ? next : other,
        mergeKey: '',
        selected: [],
        error: s.conflict ? s.error : '',
      };
    });
  }
  function flush(save: (draft: CanvasDraft, revision: number) => Promise<CanvasRecord>) {
    if (pending) return pending;
    const run = async () => {
      if (store.state.conflict) return false;
      while (store.state.draft !== store.state.saved) {
        const { draft, revision } = store.state;
        if (!draft.title.trim()) {
          store.setState(s => ({ ...s, error: 'Enter a canvas title.', saving: false }));
          return false;
        }
        store.setState(s => ({ ...s, saving: true, error: '' }));
        try {
          const result = await save(draft, revision);
          store.setState(s => ({ ...s, saved: draft, revision: result.revision }));
        } catch (error) {
          const status = (error as { status?: number }).status;
          store.setState(s => ({
            ...s,
            error: error instanceof Error ? error.message : 'Save failed.',
            saving: false,
            conflict: status === 409 || status === 404,
          }));
          return false;
        }
      }
      store.setState(s => ({ ...s, saving: false, error: '' }));
      return true;
    };
    pending = run().finally(() => {
      pending = undefined;
    });
    return pending;
  }
  return {
    store,
    commit,
    history,
    flush,
    setPage: (page: CanvasPage, selected?: string[], key?: string) =>
      commit(
        {
          ...store.state.draft,
          document: {
            ...store.state.draft.document,
            pages: store.state.draft.document.pages.map(p => (p.id === page.id ? page : p)),
          },
        },
        selected,
        key,
        page.id,
      ),
    setSlides: (pages: CanvasPage[], index: number, selected: string[] = [], focus = true) =>
      commit(
        {
          ...store.state.draft,
          document: { ...store.state.draft.document, type: 'presentation', pages },
        },
        selected,
        '',
        pages[index].id,
        focus,
      ),
    activate: (id: string, selected: string[] = [], focus = false) =>
      store.setState(s =>
        !s.draft.document.pages.some(p => p.id === id)
          ? s
          : {
              ...s,
              activeId: id,
              selected,
              mergeKey: '',
              camera: focus ? fitCamera : s.camera,
            },
      ),
    endMerge: () => {
      if (store.state.mergeKey) store.setState(s => ({ ...s, mergeKey: '' }));
    },
    cancelMerge: (key: string) => {
      const { mergeKey, past } = store.state;
      if (key !== mergeKey || !past.length) return;
      store.setState(s => ({
        ...s,
        draft: past[past.length - 1].draft,
        past: past.slice(0, -1),
        mergeKey: '',
      }));
    },
    setCamera: (next: Camera | ((current: Camera) => Camera)) =>
      store.setState(s => ({ ...s, camera: typeof next === 'function' ? next(s.camera) : next })),
    reset: (next: CanvasRecord) => store.setState(() => initial(next)),
  };
}
