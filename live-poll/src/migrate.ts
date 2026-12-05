// Creates the tables. `pnpm build` runs it, and a deployment's build receives the
// database variables, so each environment is migrated before it goes live.

// Locally the variables come from .env; a deployment's build gets them from the platform.
try {
  process.loadEnvFile();
} catch {
  // No .env file.
}
const { db } = await import('./db.js');

await db.batch(
  [
    `CREATE TABLE IF NOT EXISTS polls (
      code TEXT PRIMARY KEY,
      question TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('open', 'closed')),
      total_votes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      closed_at TEXT
    )`,
    'CREATE INDEX IF NOT EXISTS polls_created_at ON polls (created_at)',
    `CREATE TABLE IF NOT EXISTS poll_options (
      poll_code TEXT NOT NULL REFERENCES polls (code),
      position INTEGER NOT NULL,
      label TEXT NOT NULL,
      votes INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (poll_code, position)
    )`,
    `CREATE TABLE IF NOT EXISTS votes (
      poll_code TEXT NOT NULL REFERENCES polls (code),
      device_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      voted_at TEXT NOT NULL,
      PRIMARY KEY (poll_code, device_id)
    )`,
  ],
  'write'
);

console.log('Poll tables are up to date.');
db.close();
