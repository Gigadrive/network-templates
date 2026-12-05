import { createClient, type Client } from '@libsql/client';
import { GIGADRIVE_DATABASE_MAIN_TOKEN, GIGADRIVE_DATABASE_MAIN_URL } from '$app/env/private';

let client: Client | undefined;

/**
 * The `main` database declared in gigadrive.yaml. On Gigadrive Network the platform injects both
 * variables; locally the URL is a SQLite file (file:local.db) and needs no token. One client is
 * shared by every request so its HTTPS connections are reused.
 */
export function db(): Client {
  if (!client) {
    if (!GIGADRIVE_DATABASE_MAIN_URL) {
      throw new Error('GIGADRIVE_DATABASE_MAIN_URL is not set. Locally, copy .env.example to .env.');
    }
    client = createClient({ url: GIGADRIVE_DATABASE_MAIN_URL, authToken: GIGADRIVE_DATABASE_MAIN_TOKEN });
  }
  return client;
}
