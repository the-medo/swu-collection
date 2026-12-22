import { z } from 'zod';
import { SwuAspect } from '../../types/enums.ts';

export const pageWidth = 1920,
  pageHeight = 1080,
  maxObjectSize = 8192,
  canvasSlideLimit = 50,
  canvasObjectLimit = 300;
export const canvasRequestLimit = 500_000;
const id = z.uuid();
const coordinate = z.number().min(-100_000_000).max(100_000_000);
const dimension = z.number().min(1).max(maxObjectSize);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const box = {
  locked: z.boolean().optional(),
  id,
  x: coordinate,
  y: coordinate,
  w: dimension,
  h: dimension,
  rotation: z.number().min(-360).max(360),
};
const typography = {
  ...box,
  color,
  text: z.string().max(1200),
  fontSize: z.number().min(1).max(1200),
};
const endpoint = z
  .strictObject({ x: coordinate, y: coordinate, targetId: id.optional() })
  .refine(
    p => !p.targetId || (Math.abs(p.x) <= 0.5 && Math.abs(p.y) <= 0.5),
    'Anchors must be inside the target.',
  );
const catalogKey = z.string().min(1).max(256);
export const objectSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...box,
    kind: z.literal('card'),
    cardId: catalogKey,
    variantId: catalogKey,
    // Original physical copy in an imported pool. The object ID remains
    // the identity for edits, duplicates, groups and arrow targets.
    cardPoolNumber: z.int().nonnegative().optional(),
    face: z.enum(['front', 'back']),
    amount: z.int().min(1).max(999),
    showAmount: z.boolean(),
  }),
  z.strictObject({
    ...typography,
    kind: z.literal('headline'),
    mode: z.enum(['linked', 'custom', 'hidden']),
  }),
  z.strictObject({ ...typography, kind: z.enum(['title', 'text', 'note']) }),
  z.strictObject({ ...box, kind: z.literal('highlight'), color }),
  z.strictObject({
    id,
    kind: z.literal('arrow'),
    locked: z.boolean().optional(),
    start: endpoint,
    end: endpoint,
    color,
    stroke: z.number().min(1).max(180),
  }),
]);
export const canvasLayouts = [
  'row',
  'column',
  'grid',
  'spread',
  'fan',
  'stack',
  'cascade',
  'ring',
  'free',
] as const;
export const groupSchema = z.strictObject({
  id,
  // Moving the penultimate card out keeps the folder, its name and layout.
  members: z.array(id).min(1).max(canvasObjectLimit),
  header: z.string().max(120),
  // Deck sections share a size even when one contains just a single card.
  headerFontSize: z.number().min(16).max(38).optional(),
  showTotal: z.boolean(),
  layout: z.enum(canvasLayouts),
  gap: z.number().min(0).max(100),
  spread: z.number().min(0).max(100),
  // Fraction of the user's chosen size currently displayed after auto-fit.
  fitScale: z.number().min(0.000001).max(1).optional(),
});
// Older drafts use 1600 × 900 page units. Upgrade on read so IDs, rotations
// and card-relative arrow anchors survive without a destructive data rewrite.
export function toFullHD(o: CanvasObject): CanvasObject {
  const factor = pageWidth / 1600;
  const scale = (p: Endpoint) => (p.targetId ? p : { x: p.x * factor, y: p.y * factor });
  if (o.kind === 'arrow')
    return { ...o, start: scale(o.start), end: scale(o.end), stroke: o.stroke * factor };
  return {
    ...o,
    x: o.x * factor,
    y: o.y * factor,
    w: o.w * factor,
    h: o.h * factor,
    ...('fontSize' in o ? { fontSize: o.fontSize * factor } : {}),
  };
}
export function isArrowTarget(o: CanvasObject): o is CanvasBox {
  return o.kind !== 'arrow' && (o.kind !== 'headline' || o.mode !== 'hidden');
}

export function hasHeader(group: CanvasGroup) {
  return !!group.header || group.showTotal;
}

export function arrowTargetIds(page: { objects: CanvasObject[]; groups: CanvasGroup[] }) {
  return new Set([
    ...page.objects.filter(isArrowTarget).map(o => o.id),
    ...page.groups.filter(hasHeader).map(g => g.id),
  ]);
}

// Imported placement IDs remain separate from mutable group membership.
// The source identifier is a reference, never an access grant.
export const sourceSchema = z
  .strictObject({
    kind: z.enum(['deck', 'pool']),
    id: z.guid(),
    group: z.enum(['none', 'type', 'cost', 'aspect', 'rarity']),
    copies: z.enum(['counts', 'hidden', 'separate']),
    sort: z.enum(['name', 'cost', 'type', 'aspect', 'amount', 'number']),
    totals: z.boolean(),
    include: z.array(z.enum(['sideboard', 'maybeboard', 'unused', 'trash'])).max(4),
    sections: z
      .array(
        z.strictObject({
          key: z.string().min(1).max(120),
          groupId: id,
          members: z.array(id).max(canvasObjectLimit),
        }),
      )
      .max(canvasObjectLimit),
  })
  .refine(s => {
    const ids = s.sections.flatMap(section => section.members);
    return (
      ids.length <= canvasObjectLimit &&
      new Set(ids).size === ids.length &&
      new Set(s.sections.map(g => g.groupId)).size === s.sections.length
    );
  }, 'Each imported placement belongs to one source section.');
export type CanvasSourceLink = z.infer<typeof sourceSchema>;
export const pageSchema = z
  .strictObject({
    id,
    width: z.literal(pageWidth),
    source: sourceSchema.optional(),
    height: z.literal(pageHeight),
    background: z.strictObject({
      aspects: z
        .array(z.enum(SwuAspect))
        .max(6)
        .refine(a => a.length === new Set(a).size),
      grain: z.boolean(),
      color: color.optional(),
      imageId: id.toLowerCase().optional(),
    }),
    objects: z.array(objectSchema).min(1).max(canvasObjectLimit),
    groups: z.array(groupSchema).max(canvasObjectLimit),
  })
  .refine(page => {
    const ids = [page.id, ...page.objects.map(o => o.id), ...page.groups.map(g => g.id)];
    if (
      ids.length !== new Set(ids).size ||
      page.objects.filter(o => o.kind === 'headline').length !== 1
    )
      return false;
    const cards = new Set(page.objects.filter(o => o.kind === 'card').map(o => o.id));
    const targets = arrowTargetIds(page);
    const members = page.groups.flatMap(g => g.members);
    return (
      new Set(members).size === members.length &&
      members.every(id => cards.has(id)) &&
      page.objects.every(
        o =>
          o.kind !== 'arrow' || [o.start, o.end].every(p => !p.targetId || targets.has(p.targetId)),
      )
    );
  }, 'Invalid object IDs, groups or arrow targets.');
const legacyPage = z
  .strictObject({ ...pageSchema.shape, width: z.literal(1600), height: z.literal(900) })
  .transform(page => ({
    ...page,
    width: pageWidth,
    height: pageHeight,
    objects: page.objects.map(toFullHD),
  }))
  .pipe(pageSchema);
export const canvasLayoutSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    type: z.enum(['classic', 'presentation']).optional(),
    pages: z
      .array(z.union([pageSchema, legacyPage]))
      .min(1)
      .max(canvasSlideLimit),
  })
  .refine(({ pages }) => {
    const ids = pages.flatMap(page => [
      page.id,
      ...page.objects.map(o => o.id),
      ...page.groups.map(g => g.id),
    ]);
    return new Set(ids).size === ids.length;
  }, 'Slide, object and group IDs must be unique across the canvas.');
// Only IDs cross the write boundary. Resolved URLs belong to the editor view.
export const draftSchema = z.strictObject({
  title: z.string().trim().min(1).max(140),
  document: canvasLayoutSchema,
});
export const revisionSchema = z.strictObject({ revision: z.int().min(0).max(2147483646) });
export const saveCanvasSchema = draftSchema.extend({
  ...revisionSchema.shape,
  // Older tabs mark layout-only saves. They still go through the same file ownership checks.
  reuseImages: z.literal(true).optional(),
});
export type CanvasPage = z.infer<typeof pageSchema>;
export type CanvasGroup = z.infer<typeof groupSchema>;
export type CanvasObject = z.infer<typeof objectSchema>;
export type CanvasCard = Extract<CanvasObject, { kind: 'card' }>;
export type CanvasBox = Exclude<CanvasObject, { kind: 'arrow' }>;
export type Endpoint = z.infer<typeof endpoint>;
export type CanvasImages = Record<string, string>;
export type CanvasDraft = {
  title: string;
  document: z.infer<typeof canvasLayoutSchema> & { images?: CanvasImages };
};
export type CanvasRecord = CanvasDraft & {
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
};
export const canvasFilters = z.object({
  search: z.string().trim().max(140).optional(),
  type: z.enum(['classic', 'presentation']).optional(),
  sharing: z.enum(['private', 'fixed', 'live']).optional(),
});
export type CanvasFilters = z.infer<typeof canvasFilters>;
export type CanvasTile = Omit<CanvasRecord, 'document'> & {
  presentation: boolean;
  sharing: NonNullable<CanvasFilters['sharing']>;
  preview: CanvasPage | null;
  images?: CanvasImages;
};
export function isPresentation(document: CanvasDraft['document']) {
  // Older saves have no explicit type. Keep every existing slide accessible.
  return document.type ? document.type === 'presentation' : document.pages.length > 1;
}
export function visiblePages(document: CanvasDraft['document']) {
  return isPresentation(document) || document.pages.length === 1
    ? document.pages
    : document.pages.slice(0, 1);
}
export const defaultLayout = { layout: 'free', gap: 22, spread: 48 } as const;

export function blankCanvas(): CanvasDraft {
  return {
    title: 'Untitled canvas',
    document: {
      schemaVersion: 1,
      pages: [
        {
          id: crypto.randomUUID(),
          width: pageWidth,
          height: pageHeight,
          background: { aspects: [], grain: true },
          groups: [],
          objects: [
            {
              kind: 'headline',
              id: crypto.randomUUID(),
              x: pageWidth / 2,
              y: 108,
              w: 1608,
              h: 144,
              rotation: 0,
              color: '#ffffff',
              text: '',
              fontSize: 76.8,
              mode: 'linked',
            },
          ],
        },
      ],
    },
  };
}
