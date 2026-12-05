import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** A short link: /<slug> redirects to url. */
export const links = sqliteTable('links', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  slug: text('slug').notNull().unique(),
  url: text('url').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

/**
 * One row per redirect, written by the redirect route. The nightly roll-up folds every row
 * from before today (UTC) into daily_clicks and deletes it, so this table stays small.
 */
export const clicks = sqliteTable(
  'clicks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    linkId: integer('link_id')
      .notNull()
      .references(() => links.id, { onDelete: 'cascade' }),
    at: integer('at').notNull(), // Unix time in milliseconds
  },
  (table) => [index('clicks_at_idx').on(table.at)],
);

/** Rolled-up click counts, one row per link and UTC day (YYYY-MM-DD). */
export const dailyClicks = sqliteTable(
  'daily_clicks',
  {
    linkId: integer('link_id')
      .notNull()
      .references(() => links.id, { onDelete: 'cascade' }),
    day: text('day').notNull(),
    count: integer('count').notNull(),
  },
  (table) => [primaryKey({ columns: [table.linkId, table.day] })],
);

export type Link = typeof links.$inferSelect;
