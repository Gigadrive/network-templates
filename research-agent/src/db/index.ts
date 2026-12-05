import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';

import * as schema from './schema';

const url = process.env.GIGADRIVE_DATABASE_MAIN_URL;
if (!url) {
  throw new Error('GIGADRIVE_DATABASE_MAIN_URL is not set. Locally, copy .env.example to .env.local.');
}

// On Gigadrive Network both variables are injected for the `main` database declared in
// gigadrive.yaml. Locally the URL is a SQLite file (file:local.db) and needs no token.
export const client = createClient({
  url,
  authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN,
  // Locally, steps and the workflow runtime write to the same file at once: wait for the lock
  // instead of failing. The hosted database ignores this.
  timeout: 5_000,
});

export const db = drizzle(client, { schema });
export { schema };
