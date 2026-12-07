// Runs the bot on your machine. Deployments do not use this file: the platform
// calls the app's fetch handler in app.ts directly.

import { serve } from '@hono/node-server';
import app from './app.js';

const port = Number(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port }, () => {
  console.log(`Discord bot listening on http://localhost:${port} (local mode: reminders and /ask run in this process)`);
});
