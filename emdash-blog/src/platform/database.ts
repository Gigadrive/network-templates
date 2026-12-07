import './site-url';

import { LibsqlDialect } from '@libsql/kysely-libsql';
import type { Dialect } from 'kysely';

/**
 * EmDash's database. On Gigadrive Network the platform sets the URL and a
 * read-write token for the `main` database in every Function; locally the
 * same client opens a SQLite file.
 */
export function createDialect(): Dialect {
  return new LibsqlDialect({
    url: process.env.GIGADRIVE_DATABASE_MAIN_URL || 'file:./data/emdash.db',
    authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN,
  });
}
