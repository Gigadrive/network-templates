// Creates the tables the app needs. It runs before every build, so a new environment's empty
// database is ready before the first request, and again before `pnpm dev`. Every statement is
// idempotent, so running it twice changes nothing.
import { createClient } from '@libsql/client';

// Locally, read .env the way the dev server does. On Gigadrive Network the build already has the
// database variables in its environment, and there is no .env file.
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

await db.batch(
  [
    // What to check. The last_* columns hold the latest result so the status page reads one row
    // per monitor; consecutive_failures and first_failure_at drive incidents.
    `CREATE TABLE IF NOT EXISTS monitors (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      expected_status INTEGER NOT NULL DEFAULT 200,
      created_at INTEGER NOT NULL,
      last_checked_at INTEGER,
      last_ok INTEGER,
      last_status_code INTEGER,
      last_latency_ms INTEGER,
      last_error TEXT,
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      first_failure_at INTEGER
    )`,
    // Every single check, kept for seven days. run_id is the queue message id, so a message that
    // is delivered twice records each monitor's result once.
    `CREATE TABLE IF NOT EXISTS checks (
      id INTEGER PRIMARY KEY,
      monitor_id INTEGER NOT NULL REFERENCES monitors (id) ON DELETE CASCADE,
      run_id TEXT NOT NULL,
      checked_at INTEGER NOT NULL,
      ok INTEGER NOT NULL,
      status_code INTEGER,
      latency_ms INTEGER,
      error TEXT,
      UNIQUE (monitor_id, run_id)
    )`,
    'CREATE INDEX IF NOT EXISTS checks_checked_at ON checks (checked_at)',
    // One row per monitor and UTC day, kept for 90 days: what the uptime bars are drawn from.
    `CREATE TABLE IF NOT EXISTS daily_stats (
      monitor_id INTEGER NOT NULL REFERENCES monitors (id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      checks INTEGER NOT NULL DEFAULT 0,
      up INTEGER NOT NULL DEFAULT 0,
      latency_total INTEGER NOT NULL DEFAULT 0,
      latency_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (monitor_id, day)
    )`,
    // An incident opens after two failed checks in a row and resolves on the next success.
    `CREATE TABLE IF NOT EXISTS incidents (
      id INTEGER PRIMARY KEY,
      monitor_id INTEGER NOT NULL REFERENCES monitors (id) ON DELETE CASCADE,
      started_at INTEGER NOT NULL,
      resolved_at INTEGER,
      failed_checks INTEGER NOT NULL DEFAULT 0,
      last_error TEXT
    )`,
    'CREATE INDEX IF NOT EXISTS incidents_started_at ON incidents (started_at)',
  ],
  'write'
);

console.log('Database is up to date.');
db.close();
