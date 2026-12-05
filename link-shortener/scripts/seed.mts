// Fills the local database with demo links and two weeks of clicks.
// Usage: pnpm db:migrate && pnpm db:seed
// It only runs against a local file (file:...), and replaces everything in it.
import nextEnv from '@next/env';

nextEnv.loadEnvConfig(process.cwd());

const url = process.env.GIGADRIVE_DATABASE_MAIN_URL ?? '';
if (!url.startsWith('file:')) {
  console.error('Refusing to seed: GIGADRIVE_DATABASE_MAIN_URL is not a local file: URL.');
  process.exit(1);
}

const { db } = await import('../src/db');
const { clicks, dailyClicks, links } = await import('../src/db/schema');
const { lastDays, startOfUtcDay, CHART_DAYS } = await import('../src/lib/links');

// A small deterministic random generator, so every seed produces the same chart.
let state = 20261205;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// Each link: how many days ago it was created, and its expected clicks per day (i = 0 is today).
const demo: { slug: string; url: string; createdDaysAgo: number; perDay: (daysAgo: number) => number }[] = [
  {
    slug: 'winter-sale',
    url: 'https://shop.example.com/collections/winter?utm_source=newsletter&utm_medium=email&utm_campaign=winter-2026',
    createdDaysAgo: 9,
    // Newsletter went out 8 days ago: a spike, then a long tail.
    perDay: (d) => (d > 8 ? 0 : d === 8 ? 412 : Math.round(260 * Math.pow(0.68, 7 - d) + 18)),
  },
  {
    slug: 'docs',
    url: 'https://docs.gigadrive.de/network/databases/drizzle',
    createdDaysAgo: 40,
    perDay: (d) => {
      const weekday = new Date(Date.now() - d * 864e5).getUTCDay();
      return weekday === 0 || weekday === 6 ? 22 : 64;
    },
  },
  {
    slug: 'talk-slides',
    url: 'https://events.example.org/2026/talks/sqlite-at-the-edge/slides.pdf',
    createdDaysAgo: 5,
    perDay: (d) => (d > 4 ? 0 : [38, 51, 74, 133, 186][d] ?? 0),
  },
  {
    slug: 'hiring',
    url: 'https://jobs.example.com/engineering/platform-engineer-berlin',
    createdDaysAgo: 30,
    perDay: () => 14,
  },
  {
    slug: 'podcast-42',
    url: 'https://podcast.example.com/episodes/42-databases-per-environment',
    createdDaysAgo: 21,
    perDay: (d) => Math.max(4, 40 - d * 2),
  },
  {
    slug: 'k7m2qx',
    url: 'https://github.com/Gigadrive/network-templates',
    createdDaysAgo: 2,
    perDay: (d) => (d > 1 ? 0 : 9),
  },
];

const now = new Date();
const today = startOfUtcDay(now).getTime();
const days = lastDays(CHART_DAYS + 30, now).reverse(); // days[0] is today

await db.delete(clicks);
await db.delete(dailyClicks);
await db.delete(links);

for (const item of demo) {
  const createdAt = new Date(today - item.createdDaysAgo * 864e5 + 9.5 * 36e5);
  const [link] = await db.insert(links).values({ slug: item.slug, url: item.url, createdAt }).returning();
  if (!link) throw new Error(`Could not insert ${item.slug}`);

  const rolledUp: { linkId: number; day: string; count: number }[] = [];
  for (let d = 1; d < Math.min(item.createdDaysAgo + 1, days.length); d++) {
    const count = Math.round(item.perDay(d) * (0.85 + random() * 0.3));
    if (count > 0) rolledUp.push({ linkId: link.id, day: days[d]!, count });
  }
  if (rolledUp.length > 0) await db.insert(dailyClicks).values(rolledUp);

  // Today's clicks stay raw, as they would be before tonight's roll-up.
  const elapsed = now.getTime() - today;
  const todayCount = Math.round(item.perDay(0) * (elapsed / 864e5) * (0.85 + random() * 0.3));
  const raw = Array.from({ length: todayCount }, () => ({ linkId: link.id, at: today + Math.floor(random() * elapsed) }));
  for (let i = 0; i < raw.length; i += 200) await db.insert(clicks).values(raw.slice(i, i + 200));
}

console.log(`Seeded ${demo.length} links.`);
