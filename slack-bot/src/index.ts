// The whole bot is one Hono app, deployed as one Function.
//
//   POST /slack/events, /slack/commands, /slack/interactions   Slack calls these (intake.ts)
//   POST /queues/slack                                          the queue pushes each job here (consumer.ts)
//   GET  /                                                      setup and recent jobs (page.ts)
//
// The Slack endpoints have three seconds to answer, a cold start included, so they
// load only what they need. The consumer and the page, with the database client
// and the job handlers, are loaded on their first request.

import { Hono } from 'hono';
import { CONSUMER_PATH } from './config.js';
import { intake } from './intake.js';

const app = new Hono();

app.route('/', intake);
app.post(CONSUMER_PATH, async (c) => (await import('./consumer.js')).consume(c.req.raw));
app.get('/', async (c) => (await import('./page.js')).renderPage(c));

app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError((error, c) => {
  console.error(error);
  return c.json({ error: 'Something went wrong' }, 500);
});

// The platform serves this fetch handler; src/dev.ts serves it on your machine.
export default app;
