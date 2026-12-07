// Creates the tables. `pnpm build` runs it, and a deployment's build receives the database
// variables, so each environment is migrated before it goes live.

// Locally the variables come from .env; a deployment's build gets them from the platform.
try {
  process.loadEnvFile();
} catch {
  // No .env file.
}
const { db } = await import('./db.js');

await db.batch(
  [
    `CREATE TABLE IF NOT EXISTS games (
      id TEXT PRIMARY KEY,
      invite TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK (status IN ('lobby', 'active', 'finished')),
      turn_seconds INTEGER NOT NULL,
      round_limit INTEGER NOT NULL,
      state TEXT,
      version INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS games_status_updated ON games (status, updated_at)',
    `CREATE TABLE IF NOT EXISTS seats (
      game_id TEXT NOT NULL REFERENCES games (id),
      seat INTEGER NOT NULL,
      name TEXT NOT NULL,
      banner TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      joined_at TEXT NOT NULL,
      PRIMARY KEY (game_id, seat),
      UNIQUE (game_id, banner)
    )`,
  ],
  'write'
);

console.log('Game tables are up to date.');
db.close();
