/**
 * Creates the tables. `pnpm build` runs this after compiling, so every deployment migrates its
 * environment's database before it serves traffic. Each statement is idempotent.
 */
import { db } from './client.js';

const statements = [
  `CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    file_name TEXT NOT NULL,
    size INTEGER NOT NULL,
    status TEXT NOT NULL,
    input_key TEXT NOT NULL,
    upload_session_id TEXT,
    upload_expires_at INTEGER,
    attempt INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    queued_at INTEGER,
    started_at INTEGER,
    finished_at INTEGER,
    updated_at INTEGER NOT NULL,
    bytes_read INTEGER NOT NULL DEFAULT 0,
    rows_read INTEGER NOT NULL DEFAULT 0,
    rows_valid INTEGER NOT NULL DEFAULT 0,
    rows_invalid INTEGER NOT NULL DEFAULT 0,
    rows_duplicate INTEGER NOT NULL DEFAULT 0,
    delimiter TEXT,
    columns TEXT,
    problems TEXT,
    error TEXT,
    cleaned_key TEXT,
    cleaned_size INTEGER,
    errors_key TEXT,
    errors_size INTEGER
  )`,
  'CREATE INDEX IF NOT EXISTS jobs_created ON jobs (created_at)',
];

await db.batch(statements, 'write');
// A table created by an earlier version of this template lacks the upload expiry.
const columns = await db.execute('PRAGMA table_info(jobs)');
if (!columns.rows.some((row) => row.name === 'upload_expires_at')) {
  await db.execute('ALTER TABLE jobs ADD COLUMN upload_expires_at INTEGER');
}
console.log(`Database ready (${statements.length} statements applied)`);
db.close();
