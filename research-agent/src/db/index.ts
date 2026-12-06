import { type Client, createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';

import { inWriteTurn } from '../world/sql';
import * as schema from './schema';

const url = process.env.GIGADRIVE_DATABASE_MAIN_URL;
if (!url) {
  throw new Error('GIGADRIVE_DATABASE_MAIN_URL is not set. Locally, copy .env.example to .env.local.');
}

// On Gigadrive Network both variables are injected for the `main` database declared in
// gigadrive.yaml. Locally the URL is a SQLite file (file:local.db) and needs no token.
export const client = createClient({ url, authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN });

const local = url.startsWith('file:');

/**
 * The client the app's own queries use. Locally, the app and the workflow runtime write to the
 * same file from the same process, on different connections, so the app's statements take their
 * turn with the workflow's transactions instead of failing with SQLITE_BUSY. (A busy timeout
 * would wait too, but it blocks the whole process while it waits.) The hosted database needs none
 * of this.
 */
const appClient: Client = local
  ? new Proxy(client, {
      get(target, property, receiver) {
        if (property === 'execute' || property === 'batch') {
          const method = Reflect.get(target, property, receiver) as (...args: unknown[]) => Promise<unknown>;
          return (...args: unknown[]) => inWriteTurn(() => method.apply(target, args));
        }
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    })
  : client;

if (local) {
  // In WAL mode readers never wait for a writer. The setting is stored in the file.
  void inWriteTurn(() => client.execute('PRAGMA journal_mode = WAL')).catch(() => undefined);
}

export const db = drizzle(appClient, { schema });
export { schema };
