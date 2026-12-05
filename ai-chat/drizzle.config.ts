import { defineConfig } from 'drizzle-kit';

// The build runs `drizzle-kit migrate` against the environment it deploys to. Locally the
// same command migrates a SQLite file instead.
export default defineConfig({
  schema: './server/db/schema.ts',
  out: './drizzle',
  dialect: 'turso',
  dbCredentials: {
    url: process.env.GIGADRIVE_DATABASE_MAIN_URL ?? 'file:local.db',
    authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN,
  },
});
