import { createClient } from '@libsql/client';

/**
 * Astro session store in the platform database.
 *
 * EmDash keeps the signed-in user in the Astro session. Node's default store
 * is a directory on local disk, which a Serverless Function does not share
 * between its instances, so sessions live in a table next to EmDash's own.
 */
const client = createClient({
  url: process.env.GIGADRIVE_DATABASE_MAIN_URL || 'file:./data/emdash.db',
  authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN,
});

// A session ends seven days after sign-in, however often it is used, so a
// copied cookie stops working. Updates keep the original expiry.
const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

let ready: Promise<unknown> | undefined;
const ensureTable = () =>
  (ready ??= client
    .execute(
      `CREATE TABLE IF NOT EXISTS app_sessions (
        id TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      )`
    )
    .catch((error) => {
      ready = undefined;
      throw error;
    }));

export default function sessionDriver() {
  return {
    async getItem(key: string) {
      await ensureTable();
      const { rows } = await client.execute({
        sql: 'SELECT value FROM app_sessions WHERE id = ? AND expires_at > ?',
        args: [key, Date.now()],
      });
      const value = rows[0]?.value;
      return typeof value === 'string' ? value : null;
    },
    async setItem(key: string, value: unknown) {
      await ensureTable();
      const expiresAt = Date.now() + SESSION_LIFETIME_MS;
      await client.batch(
        [
          {
            sql: `INSERT INTO app_sessions (id, value, expires_at) VALUES (?, ?, ?)
                  ON CONFLICT(id) DO UPDATE SET value = excluded.value`,
            args: [key, typeof value === 'string' ? value : JSON.stringify(value), expiresAt],
          },
          { sql: 'DELETE FROM app_sessions WHERE expires_at <= ?', args: [Date.now()] },
        ],
        'write'
      );
    },
    async removeItem(key: string) {
      await ensureTable();
      await client.execute({ sql: 'DELETE FROM app_sessions WHERE id = ?', args: [key] });
    },
  };
}
