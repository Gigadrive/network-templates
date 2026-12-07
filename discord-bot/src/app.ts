// The whole bot is one Hono app, deployed as one Function.
//
//   POST /interactions       Discord sends every command and button press here (interactions.ts)
//   POST /queues/reminders   the reminders queue pushes each due reminder here (remind.ts)
//   POST /queues/answers     the answers queue pushes each /ask question here (ask.ts)
//   GET  /                   the setup page (setup-page.ts)

import { Hono } from 'hono';
import { answer } from './ask.js';
import { interactions } from './interactions.js';
import { ANSWERS_CONSUMER_PATH, answers, REMINDERS_CONSUMER_PATH, reminders } from './queues.js';
import { deliverReminder } from './remind.js';
import { setupPage } from './setup-page.js';

const app = new Hono();

app.route('/', interactions);
app.route('/', setupPage);

// The SDK's handler checks the platform's signature on each delivery, answers 401
// to anything unsigned, and turns what the function throws into retry or dead letter.
const reminderConsumer = reminders.handler((job) => deliverReminder(job));
const answerConsumer = answers.handler((job, meta) => answer(job, meta));
app.post(REMINDERS_CONSUMER_PATH, (c) => reminderConsumer(c.req.raw));
app.post(ANSWERS_CONSUMER_PATH, (c) => answerConsumer(c.req.raw));

app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError((error, c) => {
  console.error(error);
  return c.json({ error: 'Something went wrong' }, 500);
});

// On Gigadrive Network the runtime calls this fetch handler for every request.
export default app;
