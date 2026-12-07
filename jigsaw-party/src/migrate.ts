// Creates the tables. `pnpm build` runs it, and a deployment's build receives the
// database variables, so each environment is migrated before it goes live.

import { randomBytes } from 'node:crypto';

// Locally the variables come from .env; a deployment's build gets them from the platform.
try {
  process.loadEnvFile();
} catch {
  // No .env file.
}
const { db } = await import('./db.js');

await db.batch(
  [
    `CREATE TABLE IF NOT EXISTS rooms (
      code TEXT PRIMARY KEY,
      picture TEXT NOT NULL,
      photo_key TEXT,
      aspect REAL NOT NULL,
      cols INTEGER NOT NULL,
      rows INTEGER NOT NULL,
      seed INTEGER NOT NULL,
      state TEXT NOT NULL,
      creator TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    )`,
    'CREATE INDEX IF NOT EXISTS rooms_created_at ON rooms (created_at)',
    'CREATE INDEX IF NOT EXISTS rooms_creator ON rooms (creator, created_at)',
    'CREATE INDEX IF NOT EXISTS rooms_updated_at ON rooms (updated_at)',
    `CREATE TABLE IF NOT EXISTS settings (
      name TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,
    // Generated once per environment; see visitorId in db.ts.
    { sql: "INSERT OR IGNORE INTO settings (name, value) VALUES ('visitor_key', ?)", args: [randomBytes(32).toString('hex')] },
  ],
  'write'
);

console.log('Puzzle tables are up to date.');
db.close();
