import { randomInt } from 'node:crypto';

import { desc, eq, lt, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clicks, dailyClicks, links, type Link } from '@/db/schema';

export const CHART_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
// Paths the app itself answers. A link with one of these slugs could never be reached.
const RESERVED_SLUGS = new Set(['admin', 'api']);
const RANDOM_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // no 0/o, 1/l/i
const MAX_URL_LENGTH = 2048;

/** Start of the UTC day that contains `date`. */
export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** The last `count` UTC days as YYYY-MM-DD, oldest first, ending today. */
export function lastDays(count: number, now = new Date()): string[] {
  const today = startOfUtcDay(now).getTime();
  return Array.from({ length: count }, (_, i) =>
    new Date(today - (count - 1 - i) * DAY_MS).toISOString().slice(0, 10),
  );
}

export function normalizeSlug(input: string): string {
  return input.trim().toLowerCase();
}

export function validateSlug(slug: string): string | null {
  if (!SLUG_PATTERN.test(slug)) {
    return 'Use 1 to 64 letters, digits or hyphens, starting and ending with a letter or digit.';
  }
  if (RESERVED_SLUGS.has(slug)) return `"${slug}" is used by the app itself. Pick another slug.`;
  return null;
}

/** Returns the normalized URL, or an error message. */
export function validateUrl(input: string): { url: string } | { error: string } {
  const value = input.trim();
  if (!value) return { error: 'Enter the URL the short link should open.' };
  if (value.length > MAX_URL_LENGTH) return { error: `URLs can be at most ${MAX_URL_LENGTH} characters.` };
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { error: 'That is not a valid URL. Include the scheme, for example https://example.com/page.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { error: 'Only http and https URLs can be shortened.' };
  }
  if (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost') {
    return { error: 'The URL needs a full host name, such as example.com.' };
  }
  return { url: parsed.toString() };
}

function randomSlug(length = 6): string {
  let slug = '';
  for (let i = 0; i < length; i++) slug += RANDOM_ALPHABET[randomInt(RANDOM_ALPHABET.length)];
  return slug;
}

function isUniqueViolation(error: unknown): boolean {
  const text = String(error instanceof Error ? `${error.message} ${String(error.cause)}` : error);
  return text.includes('UNIQUE constraint failed');
}

export async function findLinkBySlug(slug: string): Promise<Link | undefined> {
  const normalized = normalizeSlug(slug);
  // Paths that can never be a slug, such as /favicon.ico, skip the database.
  if (!SLUG_PATTERN.test(normalized)) return undefined;
  return db.query.links.findFirst({ where: eq(links.slug, normalized) });
}

export async function recordClick(linkId: number): Promise<void> {
  await db.insert(clicks).values({ linkId, at: Date.now() });
}

export type CreateLinkResult = { ok: true; link: Link } | { ok: false; field: 'url' | 'slug'; error: string };

export async function createLink(input: { url: string; slug: string }): Promise<CreateLinkResult> {
  const checked = validateUrl(input.url);
  if ('error' in checked) return { ok: false, field: 'url', error: checked.error };

  const custom = normalizeSlug(input.slug);
  if (custom) {
    const problem = validateSlug(custom);
    if (problem) return { ok: false, field: 'slug', error: problem };
  }

  // A custom slug gets one try; a random one is drawn again on the rare collision.
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = custom || randomSlug();
    try {
      const [link] = await db.insert(links).values({ slug, url: checked.url }).returning();
      if (link) return { ok: true, link };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      if (custom) return { ok: false, field: 'slug', error: `/${custom} is already taken.` };
    }
  }
  return { ok: false, field: 'slug', error: 'Could not find a free random slug. Try again.' };
}

export async function deleteLink(id: number): Promise<void> {
  // Delete the counts explicitly rather than relying on SQLite foreign key enforcement.
  await db.batch([
    db.delete(clicks).where(eq(clicks.linkId, id)),
    db.delete(dailyClicks).where(eq(dailyClicks.linkId, id)),
    db.delete(links).where(eq(links.id, id)),
  ]);
}

export type LinkWithStats = Link & { total: number; days: { day: string; count: number }[] };

/**
 * Every link with its total clicks and a count per UTC day for the last CHART_DAYS days.
 * Counts combine rolled-up days with raw clicks that the nightly job has not folded in yet,
 * so the numbers are right whether or not the cron job has run.
 */
export async function listLinksWithStats(now = new Date()): Promise<LinkWithStats[]> {
  const days = lastDays(CHART_DAYS, now);
  const firstDay = days[0]!;
  const since = Date.parse(`${firstDay}T00:00:00.000Z`);

  const [rows, totals, perDay] = await Promise.all([
    db.select().from(links).orderBy(desc(links.createdAt), desc(links.id)),
    db.all<{ linkId: number; total: number }>(sql`
      SELECT link_id AS linkId, SUM(n) AS total FROM (
        SELECT link_id, count AS n FROM daily_clicks
        UNION ALL
        SELECT link_id, COUNT(*) AS n FROM clicks GROUP BY link_id
      ) GROUP BY link_id`),
    db.all<{ linkId: number; day: string; count: number }>(sql`
      SELECT link_id AS linkId, day, SUM(n) AS count FROM (
        SELECT link_id, day, count AS n FROM daily_clicks WHERE day >= ${firstDay}
        UNION ALL
        SELECT link_id, strftime('%Y-%m-%d', at / 1000, 'unixepoch') AS day, COUNT(*) AS n
        FROM clicks WHERE at >= ${since} GROUP BY 1, 2
      ) GROUP BY 1, 2`),
  ]);

  const totalById = new Map(totals.map((t) => [Number(t.linkId), Number(t.total)]));
  const countByKey = new Map(perDay.map((r) => [`${r.linkId}:${r.day}`, Number(r.count)]));

  return rows.map((link) => ({
    ...link,
    total: totalById.get(link.id) ?? 0,
    days: days.map((day) => ({ day, count: countByKey.get(`${link.id}:${day}`) ?? 0 })),
  }));
}

/**
 * Folds every raw click from before `before` into daily_clicks and deletes it, in one
 * transaction. Running it twice for the same cutoff changes nothing the second time.
 */
export async function rollUpClicks(before: Date): Promise<{ clicks: number }> {
  const cutoff = before.getTime();
  const [, removed] = await db.batch([
    db.run(sql`
      INSERT INTO daily_clicks (link_id, day, count)
      SELECT link_id, strftime('%Y-%m-%d', at / 1000, 'unixepoch'), COUNT(*)
      FROM clicks WHERE at < ${cutoff}
      GROUP BY 1, 2
      ON CONFLICT (link_id, day) DO UPDATE SET count = daily_clicks.count + excluded.count`),
    db.delete(clicks).where(lt(clicks.at, cutoff)),
  ]);
  return { clicks: removed.rowsAffected };
}
