// Local development: serves the app on http://localhost:3000. Deployments ignore
// this file and call the fetch handler exported by index.ts.

import { serve } from '@hono/node-server';
import app from './index.js';
// Registers the consumer so jobs run in this process, since there is no queue here.
import './consumer.js';

const port = Number(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port }, () => {
  console.log(`Team Bot listening on http://localhost:${port} (local mode: jobs run in this process, without the queue)`);
});
