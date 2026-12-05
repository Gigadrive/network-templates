import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';

import * as schema from './schema';

// Gigadrive Network injects both variables for the `main` database declared in gigadrive.yaml.
// Locally, without them, the app uses the SQLite file `drizzle-kit migrate` created.
const client = createClient({
  url: process.env.GIGADRIVE_DATABASE_MAIN_URL ?? 'file:local.db',
  authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN,
});

export const db = drizzle(client, { schema });
export { schema };
