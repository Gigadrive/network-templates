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
    `CREATE TABLE IF NOT EXISTS shares (
      id TEXT PRIMARY KEY,
      file_name TEXT NOT NULL,
      object_key TEXT NOT NULL UNIQUE,
      object_id TEXT,
      upload_session_id TEXT,
      content_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      lifetime_seconds INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready')),
      created_at INTEGER NOT NULL,
      expires_at INTEGER,
      trashed_at INTEGER,
      download_count INTEGER NOT NULL DEFAULT 0,
      last_downloaded_at INTEGER
    )`,
    'CREATE INDEX IF NOT EXISTS shares_created_at ON shares (created_at)',
  ],
  'write'
);

console.log('Database is up to date.');
db.close();
