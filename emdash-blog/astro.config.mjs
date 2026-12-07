import { fileURLToPath } from 'node:url';

import node from '@astrojs/node';
import react from '@astrojs/react';
import { defineConfig } from 'astro/config';
import emdash from 'emdash/astro';

// EmDash writes adapter config into the server bundle at build time, so the
// database, storage and session modules below read their credentials from the
// environment when the Function starts instead. See README "How it works".
const entry = (path) => fileURLToPath(new URL(path, import.meta.url));

// The URL the build migrates and the Function queries. On Gigadrive Network the
// platform sets it for the `main` database; locally it is a file.
// A production build serves over HTTPS, so its session cookie takes the
// __Host- prefix: Secure, Path=/ and no Domain, so another app on the same
// parent domain cannot set or overwrite it.
const isBuild = process.argv.includes('build');

const databaseUrl = process.env.GIGADRIVE_DATABASE_MAIN_URL || 'file:./data/emdash.db';

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  session: {
    driver: { entrypoint: entry('./src/platform/session-driver.ts') },
    cookie: isBuild
      ? { name: '__Host-emdash-session', secure: true, path: '/', sameSite: 'lax' }
      : { name: 'emdash-session', path: '/', sameSite: 'lax' },
  },
  integrations: [
    react(),
    emdash({
      database: {
        entrypoint: entry('./src/platform/database.ts'),
        config: {},
        type: 'sqlite',
        migrations: {
          entrypoint: 'emdash/internal/db/libsql-migrations',
          manifestConfig: { url: databaseUrl, authTokenEnv: 'GIGADRIVE_DATABASE_MAIN_TOKEN' },
        },
      },
      storage: { entrypoint: entry('./src/platform/storage.ts'), config: {} },
    }),
  ],
  devToolbar: { enabled: false },
});
