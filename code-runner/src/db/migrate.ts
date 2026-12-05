/**
 * Creates the tables. `pnpm build` runs this after compiling, so every deployment migrates
 * its environment's database before it serves traffic. Each statement is idempotent.
 */
import { db } from './client.js';

const statements = [
  `CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    ip_hash TEXT NOT NULL,
    language TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    exit_code INTEGER,
    duration_ms INTEGER,
    microvm_id TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS runs_session_started ON runs (session_id, started_at)',
  'CREATE INDEX IF NOT EXISTS runs_ip_started ON runs (ip_hash, started_at)',
  // Runs left as running by a Function that died long ago would block the unique index below.
  `UPDATE runs SET status = 'failed' WHERE status = 'running' AND started_at < ${Date.now() - 600_000}`,
  // At most one run in progress per session, enforced by the database itself.
  `CREATE UNIQUE INDEX IF NOT EXISTS runs_one_running_per_session ON runs (session_id) WHERE status = 'running'`,
  `CREATE INDEX IF NOT EXISTS runs_running_by_ip ON runs (ip_hash) WHERE status = 'running'`,
  `CREATE TABLE IF NOT EXISTS sign_in_failures (
    ip_hash TEXT NOT NULL,
    at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS sign_in_failures_ip_at ON sign_in_failures (ip_hash, at)',
];

await db.batch(statements, 'write');
console.log(`Database ready (${statements.length} statements applied)`);
db.close();
