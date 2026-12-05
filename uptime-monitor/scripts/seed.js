// Fills an empty database with sample monitors and 90 days of history, so the status page has
// something to show before real checks accumulate. The sample URLs are
// placeholders under example.com: replace them on the admin page, or delete local.db and restart
// `pnpm dev` to start over. `pnpm seed` runs the migrations first.
import { createClient } from '@libsql/client';

try {
  process.loadEnvFile('.env');
} catch {
  // No .env file: rely on the environment.
}

const url = process.env.GIGADRIVE_DATABASE_MAIN_URL;
if (!url) {
  console.error('GIGADRIVE_DATABASE_MAIN_URL is not set. Locally, copy .env.example to .env.');
  process.exit(1);
}

const db = createClient({ url, authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN });

const { rows } = await db.execute('SELECT COUNT(*) AS count FROM monitors');
if (Number(rows[0].count) > 0) {
  console.error('The database already has monitors. The seed only fills an empty database.');
  process.exit(1);
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const INTERVAL = 5 * MINUTE;
const now = Date.now();
const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
const day = (timestamp) => new Date(timestamp).toISOString().slice(0, 10);

// A small, repeatable pseudo-random sequence, so every seed looks the same.
let state = 42;
const random = () => ((state = (state * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);
const jitter = (base) => Math.round(base * (0.8 + random() * 0.4));

// `outage` is [days ago, UTC hour, UTC minute, minutes, error]; `slowNow` makes the latest check slow.
const monitors = [
  { name: 'Website', url: 'https://www.example.com', latency: 118 },
  {
    name: 'API',
    url: 'https://api.example.com/health',
    latency: 176,
    outage: [23, 14, 5, 40, 'Expected HTTP 200, got 503'],
  },
  { name: 'Dashboard', url: 'https://app.example.com/login', latency: 241 },
  {
    name: 'Checkout',
    url: 'https://pay.example.com/health',
    latency: 302,
    outage: [61, 2, 40, 10, 'No response within 10 s'],
  },
  { name: 'Email delivery', url: 'https://mail.example.com/health', latency: 415, slowNow: 2380 },
];

const monitorRows = [];
const statements = [];
for (const [index, monitor] of monitors.entries()) {
  const id = index + 1;
  const createdAt = today - 95 * DAY;

  // Daily aggregates: 288 checks a day, fewer today, minus the outage's failed checks.
  for (let daysAgo = 89; daysAgo >= 0; daysAgo--) {
    const start = today - daysAgo * DAY;
    const checks = daysAgo === 0 ? Math.max(1, Math.floor((now - start) / INTERVAL)) : 288;
    const failed = monitor.outage && monitor.outage[0] === daysAgo ? monitor.outage[3] / 5 : 0;
    const up = checks - failed;
    statements.push({
      sql: 'INSERT INTO daily_stats (monitor_id, day, checks, up, latency_total, latency_count) VALUES (?, ?, ?, ?, ?, ?)',
      args: [id, day(start), checks, up, jitter(monitor.latency) * up, up],
    });
  }

  if (monitor.outage) {
    const [daysAgo, hour, minute, minutes, error] = monitor.outage;
    const startedAt = today - daysAgo * DAY + (hour * 60 + minute) * MINUTE;
    statements.push({
      sql: 'INSERT INTO incidents (monitor_id, started_at, resolved_at, failed_checks, last_error) VALUES (?, ?, ?, ?, ?)',
      args: [id, startedAt, startedAt + minutes * MINUTE, minutes / 5, error],
    });
  }

  // The last two hours of raw checks for the admin page, the latest one a minute ago.
  let last;
  for (let at = now - 2 * 60 * MINUTE + 4 * MINUTE; at <= now - MINUTE; at += INTERVAL) {
    const latest = at + INTERVAL > now - MINUTE;
    const latency = latest && monitor.slowNow ? monitor.slowNow : jitter(monitor.latency);
    last = { at, latency };
    statements.push({
      sql: 'INSERT INTO checks (monitor_id, run_id, checked_at, ok, status_code, latency_ms) VALUES (?, ?, ?, 1, 200, ?)',
      args: [id, `seed-${at}`, at, latency],
    });
  }

  monitorRows.push({
    sql: `INSERT INTO monitors (id, name, url, expected_status, created_at, last_checked_at, last_ok, last_status_code, last_latency_ms)
          VALUES (?, ?, ?, 200, ?, ?, 1, 200, ?)`,
    args: [id, monitor.name, monitor.url, createdAt, last.at, last.latency],
  });
}

// Monitors first, so the foreign keys of the history rows resolve.
await db.batch([...monitorRows, ...statements], 'write');
console.log(`Seeded ${monitors.length} monitors with 90 days of history.`);
db.close();
