// The three URLs Slack calls. Slack waits three seconds for an answer and retries
// or shows the user an error after that, so each one only verifies the signature,
// reads the request, puts one job on the queue and answers. Everything that calls
// Slack back, the database or the AI Gateway happens in the queue consumer.
//
//   POST /slack/events        Events API: the URL check and @mentions
//   POST /slack/commands      /later and /standup
//   POST /slack/interactions  the buttons on reminders

import { Hono, type Context } from 'hono';
import { config, MAX_BODY_BYTES, MAX_STANDUP_CHARS } from './config.js';
import { enqueue, type Job, type Origin } from './jobs.js';
import { verifySlackSignature } from './verify.js';
import { parseReminder } from './when.js';

export const intake = new Hono();

/** The raw body, once its signature checks out; otherwise the response to send. */
async function verified(c: Context): Promise<{ body: string } | Response> {
  if (!config.signingSecret) {
    return c.json({ error: 'SLACK_SIGNING_SECRET is not set, so no request can be verified.' }, 503);
  }
  if (Number(c.req.header('content-length') ?? 0) > MAX_BODY_BYTES) return c.json({ error: 'Body too large.' }, 413);
  const raw = new Uint8Array(await c.req.arrayBuffer());
  if (raw.byteLength > MAX_BODY_BYTES) return c.json({ error: 'Body too large.' }, 413);

  const verdict = verifySlackSignature(
    config.signingSecret,
    c.req.header('x-slack-request-timestamp'),
    c.req.header('x-slack-signature'),
    raw
  );
  if (!verdict.ok) return c.json({ error: verdict.reason }, 401);
  return { body: new TextDecoder().decode(raw) };
}

/** A private answer to the person who ran the command, shown at once. */
const ephemeral = (c: Context, text: string) => c.json({ response_type: 'ephemeral', text });

const LATER_USAGE =
  'Try `/later in 30m check the deploy`, `/later tomorrow 9:00 send the invoice`, `/later here friday 16:00 retro` to remind the whole channel, or `/later list`.';

intake.post('/slack/events', async (c) => {
  const request = await verified(c);
  if (request instanceof Response) return request;

  let payload: Record<string, any>;
  try {
    payload = JSON.parse(request.body);
  } catch {
    return c.json({ error: 'The body is not JSON.' }, 400);
  }

  // Slack sends this once, when you save the Request URL, and expects the challenge back.
  if (payload.type === 'url_verification') return c.json({ challenge: String(payload.challenge ?? '') });

  const event = payload.event;
  if (payload.type === 'event_callback' && event?.type === 'app_mention' && !event.bot_id && payload.event_id) {
    try {
      await enqueue(
        {
          kind: 'mention',
          teamId: String(payload.team_id),
          channelId: String(event.channel),
          userId: String(event.user),
          text: String(event.text ?? '').slice(0, 4000),
          ts: String(event.ts),
          threadTs: event.thread_ts ? String(event.thread_ts) : null,
        },
        // Slack sends an event again when it gets no answer in time; the queue keeps one.
        { deduplicationKey: `event:${payload.event_id}` }
      );
    } catch (error) {
      console.error('Could not queue the event:', error);
      // A 5xx makes Slack retry the event, up to three times.
      return c.json({ error: 'The event could not be queued.' }, 503);
    }
  }
  // Every other event the app is subscribed to is acknowledged and ignored.
  return c.body(null, 200);
});

intake.post('/slack/commands', async (c) => {
  const request = await verified(c);
  if (request instanceof Response) return request;

  const form = new URLSearchParams(request.body);
  const command = form.get('command') ?? '';
  const text = (form.get('text') ?? '').trim();
  const origin: Origin = {
    teamId: form.get('team_id') ?? '',
    userId: form.get('user_id') ?? '',
    channelId: form.get('channel_id') ?? '',
    responseUrl: form.get('response_url') ?? '',
  };
  if (!origin.teamId || !origin.userId || !origin.channelId || !origin.responseUrl) {
    return c.json({ error: 'The command is missing team_id, user_id, channel_id or response_url.' }, 400);
  }

  let job: Job;
  if (command === '/later') {
    if (text === '' || text.toLowerCase() === 'help') return ephemeral(c, LATER_USAGE);
    if (text.toLowerCase() === 'list') {
      job = { kind: 'later.list', origin };
    } else {
      const here = /^here\b/i.test(text);
      const parsed = parseReminder(here ? text.slice(4) : text, new Date(), config.timeZone);
      // A command the bot cannot read is answered right away, with nothing queued.
      if ('error' in parsed) return ephemeral(c, `${parsed.error}\n${LATER_USAGE}`);
      job = { kind: 'later.create', origin, dueAt: parsed.dueAt.toISOString(), text: parsed.text, here };
    }
  } else if (command === '/standup') {
    if (text === '') job = { kind: 'standup.show', origin };
    else if (text.toLowerCase() === 'here') job = { kind: 'standup.channel', origin };
    else if (text.length > MAX_STANDUP_CHARS) return ephemeral(c, `Keep an update to ${MAX_STANDUP_CHARS} characters.`);
    else job = { kind: 'standup.save', origin, text };
  } else {
    return ephemeral(c, `This app does not know ${command || 'that command'}. It answers /later and /standup.`);
  }

  try {
    const triggerId = form.get('trigger_id');
    await enqueue(job, triggerId ? { deduplicationKey: `command:${triggerId}` } : {});
  } catch (error) {
    console.error('Could not queue the command:', error);
    return ephemeral(c, 'The bot could not take that right now. Try again in a moment.');
  }
  // The answer follows from the queue consumer through response_url, usually within a second.
  return c.body(null, 200);
});

intake.post('/slack/interactions', async (c) => {
  const request = await verified(c);
  if (request instanceof Response) return request;

  let payload: Record<string, any>;
  try {
    payload = JSON.parse(new URLSearchParams(request.body).get('payload') ?? '');
  } catch {
    return c.json({ error: 'The body has no JSON payload field.' }, 400);
  }
  if (payload.type !== 'block_actions') return c.body(null, 200);

  const action = payload.actions?.[0];
  const origin: Origin = {
    teamId: String(payload.team?.id ?? ''),
    userId: String(payload.user?.id ?? ''),
    channelId: String(payload.channel?.id ?? payload.container?.channel_id ?? ''),
    responseUrl: String(payload.response_url ?? ''),
  };
  const reminderId = typeof action?.value === 'string' ? action.value : '';
  if (!origin.teamId || !origin.userId || !origin.responseUrl || !reminderId) return c.body(null, 200);

  let job: Job | null = null;
  if (action.action_id === 'later.cancel') job = { kind: 'later.cancel', origin, reminderId };
  const snooze = String(action.action_id).match(/^later\.snooze\.(\d+)$/);
  if (snooze) job = { kind: 'later.snooze', origin, reminderId, minutes: Math.min(Number(snooze[1]), 24 * 60) };
  if (!job) return c.body(null, 200);

  try {
    await enqueue(job, { deduplicationKey: `action:${origin.userId}:${action.action_ts ?? payload.trigger_id}` });
  } catch (error) {
    console.error('Could not queue the action:', error);
    return c.json({ error: 'The action could not be queued.' }, 503);
  }
  return c.body(null, 200);
});
