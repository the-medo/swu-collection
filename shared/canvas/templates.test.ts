import { test, expect } from 'bun:test';
import { cardList } from '../../server/db/lists.ts';
import { draftSchema } from '../types/canvas.ts';
import { sideboardBalance, templates, templateDraft, type Template } from './templates.ts';

test('editable template examples have fresh ids, valid references and distinct answer slides', () => {
  for (const key of Object.keys(templates) as Template[]) {
    const { document } = draftSchema.parse(templateDraft(key, cardList));
    expect(document.pages[0].id).not.toBe(templateDraft(key, cardList).document.pages[0].id);
    if (key === 'sideboard')
      expect(sideboardBalance(document.pages[0])).toEqual({ added: 6, removed: 6 });
    if (key === 'hand') {
      expect(document.pages.length).toBe(2);
      const cards = document.pages.map(p =>
        p.objects.filter(c => c.kind === 'card').map(c => c.cardId),
      );
      expect(cards[0]).toEqual(cards[1]);
    }
  }
});
