import { expect, test } from 'bun:test';
import {
  blankCanvas,
  canvasLayoutSchema,
  isPresentation,
  visiblePages,
  type CanvasDraft,
} from '../../../../../shared/types/canvas.ts';
import { createEditor } from './editorStore.ts';

function fixture() {
  const initial = {
    ...blankCanvas(),
    id: crypto.randomUUID(),
    createdAt: '',
    updatedAt: '',
    revision: 0,
  };
  return { initial, editor: createEditor(initial) };
}
test('editing a later slide preserves the cover and undo restores the correct active slide', () => {
  const { initial, editor } = fixture();
  const first = initial.document.pages[0];
  const next = blankCanvas().document.pages[0];
  editor.setSlides([first, next], 1);
  editor.setPage({ ...next, background: { aspects: [], grain: false } });
  const slides = editor.store.state.draft.document.pages;
  expect(slides[0]).toBe(first);
  expect(slides[1].background.grain).toBe(false);
  editor.setSlides([slides[1], slides[0]], 0);
  editor.setSlides([first], 0);
  editor.history();
  expect(editor.store.state.activeId).toBe(next.id);
  expect(editor.store.state.draft.document.pages[0].id).toBe(next.id);
  editor.history();
  expect(editor.store.state.draft.document.pages[0]).toBe(first);
  editor.history(true);
  expect(editor.store.state.draft.document.pages[1]).toBe(first);
});
test('classic keeps existing slides and only discards unused background images', () => {
  const { initial, editor } = fixture();
  const first = initial.document.pages[0];
  const second = blankCanvas().document.pages[0];
  expect(isPresentation(initial.document)).toBe(false);
  const imageId = crypto.randomUUID();
  const images = { [imageId]: 'https://images.example.com/upload.webp' };
  second.background.imageId = imageId;
  const old = { ...initial.document, pages: [first, second] };
  expect(isPresentation(old)).toBe(true);
  expect(canvasLayoutSchema.safeParse(old).success).toBe(true);
  const show = { ...old, images };
  expect(canvasLayoutSchema.safeParse(show).success).toBe(false);
  editor.commit({ ...initial, document: show }, [], '', second.id);
  editor.commit({ ...initial, document: { ...show, type: 'classic' } });
  expect(editor.store.state.activeId).toBe(first.id);
  expect(visiblePages(editor.store.state.draft.document)).toEqual([first]);
  editor.setPage({ ...first, background: { color: '#339933', grain: false, aspects: [] } });
  expect(editor.store.state.draft.document.images).toEqual(images);
  editor.history();
  editor.history();
  expect(editor.store.state.activeId).toBe(second.id);
  editor.setSlides([first], 0);
  expect(isPresentation(editor.store.state.draft.document)).toBe(true);
  expect(editor.store.state.draft.document.images).toBeUndefined();
  editor.history();
  expect(editor.store.state.draft.document.images).toEqual(images);
});
test('a late acknowledgement cannot drop typing, concurrent flushes share one queue', async () => {
  const { initial, editor } = fixture();
  const requests: string[] = [];
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  async function save(draft: CanvasDraft, revision: number) {
    requests.push(draft.title + revision);
    await wait;
    return { ...initial, ...draft, revision: revision + 1 };
  }
  editor.commit({ ...initial, title: 'A' }, [], 'title');
  const first = editor.flush(save);
  editor.commit({ ...initial, title: 'AB' }, [], 'title');
  const second = editor.flush(save);
  expect(requests).toEqual(['A0']);
  release();
  expect(await first).toBe(true);
  expect(await second).toBe(true);
  expect(requests).toEqual(['A0', 'AB1']);
  expect(editor.store.state.saved.title).toBe('AB');
  editor.history();
  expect(editor.store.state.draft.title).toBe(initial.title);
  editor.history(true);
  expect(editor.store.state.draft.title).toBe('AB');
});
test('cancelling an inline rename restores the whole edit and keeps the previous undo step', () => {
  const { initial, editor } = fixture();
  editor.commit({ ...initial, title: 'First' });
  editor.commit({ ...initial, title: 'ABC' }, ['a'], 'text-a');
  editor.commit({ ...initial, title: 'ABCD' }, ['a'], 'text-a');
  editor.cancelMerge('text-b');
  expect(editor.store.state.draft.title).toBe('ABCD');
  editor.cancelMerge('text-a');
  expect(editor.store.state.draft.title).toBe('First');
  expect(editor.store.state.selected).toEqual(['a']);
  editor.history();
  expect(editor.store.state.draft.title).toBe(initial.title);
});
test('failed saves remain editable and conflicts pause automatic retries', async () => {
  const { initial, editor } = fixture();
  editor.commit({ ...initial, title: 'Unsaved' });
  let count = 0;
  const fail = async () => {
    count++;
    throw Object.assign(Error('Changed'), { status: 409 });
  };
  await editor.flush(fail);
  editor.commit({ ...initial, title: 'Recoverable' });
  expect(await editor.flush(fail)).toBe(false);
  expect(count).toBe(1);
  expect(editor.store.state.draft.title).toBe('Recoverable');
  expect(editor.store.state.saved.title).toBe(initial.title);
  expect(editor.store.state.conflict).toBe(true);
});
