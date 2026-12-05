// The whole relay is one Express app, deployed as one Function.
//
//   POST /hooks/:source          providers send webhooks here (intake.ts)
//   POST /queues/webhooks        the queue pushes each event here (consumer.ts)
//   GET  /                       the dashboard, behind ADMIN_PASSWORD (dashboard.ts)
//   POST /test-destination/:name a destination to try the relay with (test-destination.ts)

import express, { type ErrorRequestHandler } from 'express';
import { config, MAX_BODY_BYTES } from './config.js';
import { consumer } from './consumer.js';
import { dashboard } from './dashboard.js';
import { intake } from './intake.js';
import { testDestination } from './test-destination.js';

const app = express();

// Requests reach the Function through the platform's proxy; trust it for the protocol and host.
app.set('trust proxy', true);
app.disable('x-powered-by');

app.use(intake);
app.use(consumer);
app.use(testDestination);
app.use(dashboard);

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

const onError: ErrorRequestHandler = (error, _req, res, _next) => {
  const status = typeof error === 'object' && error !== null && 'status' in error ? Number(error.status) : 500;
  if (status === 413) {
    res.status(413).json({ error: `The body is larger than ${MAX_BODY_BYTES / 1024 / 1024} MiB, the most a queue message holds.` });
    return;
  }
  if (status >= 400 && status < 500) {
    res.status(status).json({ error: 'Bad request' });
    return;
  }
  console.error(error);
  res.status(500).json({ error: 'Something went wrong' });
};
app.use(onError);

// On Gigadrive Network the platform captures this server and ignores the port.
const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => {
  console.log(`Webhook relay listening on http://localhost:${port}${config.onPlatform ? '' : ' (local mode: events are forwarded without the queue)'}`);
});
