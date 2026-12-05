import { loadEnvConfig } from '@next/env';
import { defineConfig } from 'drizzle-kit';

// Load .env.local the way `next dev` does. Variables already set (as they are in a
// Gigadrive Network build) win over the file.
loadEnvConfig(process.cwd());

const url = process.env.GIGADRIVE_DATABASE_MAIN_URL;
if (!url) {
  throw new Error('GIGADRIVE_DATABASE_MAIN_URL is not set. Locally, copy .env.example to .env.local.');
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'turso',
  dbCredentials: {
    url,
    authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN,
  },
});
