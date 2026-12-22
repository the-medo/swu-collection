import {
  check,
  customType,
  index,
  uniqueIndex,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { user } from './auth-schema.ts';
import type { CanvasDraft, CanvasImages } from '../../../shared/types/canvas.ts';
import type { ViewScope } from '../../../shared/canvas/view.ts';

export const canvas = pgTable(
  'canvas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    document: jsonb('document').$type<Omit<CanvasDraft['document'], 'images'>>().notNull(),
    // Keep image bytes out of ordinary layout reads and writes.
    images: jsonb('background_images').$type<CanvasImages>(),
    thumbnails: jsonb('background_thumbnails').$type<CanvasImages>(),
    revision: integer('revision').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  t => [
    index('canvas_user_created_idx').on(t.userId, t.createdAt.desc(), t.id.desc()),
    check('canvas_revision_check', sql`${t.revision} >= 0`),
  ],
);

// Previous layouts only. Resolve any surviving uploads against the current owner.
export const canvasVersion = pgTable(
  'canvas_version',
  {
    canvasId: uuid('canvas_id')
      .notNull()
      .references(() => canvas.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    title: text('title').notNull(),
    document: jsonb('document').$type<Omit<CanvasDraft['document'], 'images'>>().notNull(),
    savedAt: timestamp('saved_at', { withTimezone: true, precision: 3 }).notNull(),
  },
  t => [primaryKey({ columns: [t.canvasId, t.revision] })],
);

const bytes = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

// Each canvas can have one current read-only link. Keep the image out of
// editor and gallery reads, and remove it when the owner deletes the canvas.
export const canvasShare = pgTable(
  'canvas_share',
  {
    canvasId: uuid('canvas_id')
      .primaryKey()
      .references(() => canvas.id, { onDelete: 'cascade' }),
    token: uuid('token').notNull().unique().defaultRandom(),
    scope: text('scope').$type<ViewScope | 'presentation'>().notNull(),
    slideCount: integer('slide_count'),
    // Null means a fixed snapshot, including links created before live sharing.
    liveRevision: integer('live_revision'),
    pageId: uuid('page_id'),
    image: bytes('image').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  t => [
    check(
      'canvas_share_kind_check',
      sql`(${t.scope} in ('page','everything') and ${t.slideCount} is null) or (${t.scope} = 'presentation' and ${t.slideCount} is not null and ${t.slideCount} between 1 and 50 and ${t.pageId} is null)`,
    ),
    check(
      'canvas_share_live_check',
      sql`${t.liveRevision} is null or (${t.liveRevision} >= 0 and (${t.scope} = 'page') = (${t.pageId} is not null))`,
    ),
  ],
);

// The cover stays in canvas_share.image for backwards-compatible previews.
export const canvasShareSlide = pgTable(
  'canvas_share_slide',
  {
    token: uuid('token')
      .notNull()
      .references(() => canvasShare.token, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    image: bytes('image').notNull(),
  },
  t => [primaryKey({ columns: [t.token, t.position] })],
);

// A named revision belongs to its canvas. A standalone template belongs
// directly to the user and survives deletion of the canvas it came from.
export const canvasSnapshot = pgTable(
  'canvas_snapshot',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    canvasId: uuid('canvas_id').references(() => canvas.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    name: text('name').notNull(),
    draft: jsonb('draft').$type<CanvasDraft>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  t => [
    uniqueIndex('canvas_snapshot_revision_idx').on(t.canvasId, t.revision),
    index('canvas_snapshot_owner_idx').on(t.userId, t.createdAt.desc(), t.id.desc()),
    check('canvas_snapshot_name_check', sql`char_length(${t.name}) between 1 and 100`),
  ],
);
