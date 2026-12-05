import { createClient } from '@libsql/client';

/**
 * The `main` database declared in gigadrive.yaml. Every build and Function receives its URL and
 * token; locally the app falls back to a SQLite file next to the project.
 */
export const db = createClient({
  url: process.env.GIGADRIVE_DATABASE_MAIN_URL ?? 'file:local.db',
  authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN,
});
