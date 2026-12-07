// POST /queues/slack: the queue's push consumer. The SDK's handler checks the
// platform's signature on every delivery, then runs the job. Returning
// acknowledges it; RetryLaterError waits without spending an attempt (Slack rate
// limits); NonRetryableError dead-letters it (a revoked token, a channel the bot
// is not in); any other error is retried with backoff.

import { RetryLaterError } from '@gigadrive/sdk';
import { alreadyDone, prune, recordActivity, type Outcome } from './db.js';
import { jobs, runLocally, type Job } from './jobs.js';
import { answerMention } from './mention.js';
import { cancelLater, createLater, deliverLater, listLater, snoozeLater } from './reminders.js';
import { chooseChannel, digest, nudge, saveUpdate, showUpdates } from './standup.js';

async function run(job: Job, messageId: string): Promise<Outcome> {
  switch (job.kind) {
    case 'mention':
      await answerMention(job);
      return 'done';
    case 'later.create':
      await createLater(job, messageId);
      return 'done';
    case 'later.due':
      return deliverLater(job, messageId);
    case 'later.list':
      await listLater(job);
      return 'done';
    case 'later.cancel':
      await cancelLater(job);
      return 'done';
    case 'later.snooze':
      await snoozeLater(job);
      return 'done';
    case 'standup.save':
      await saveUpdate(job);
      return 'done';
    case 'standup.show':
      await showUpdates(job);
      return 'done';
    case 'standup.channel':
      await chooseChannel(job);
      return 'done';
    case 'standup.nudge':
      return nudge();
    case 'standup.digest':
      return digest();
    case 'prune':
      await prune();
      return 'done';
  }
}

/** Runs a job once per message and writes the outcome to the activity log on the status page. */
async function runOnce(job: Job, messageId: string, attempt: number) {
  // A delivery can repeat after a timeout; a job that already posted does not post twice.
  if (await alreadyDone(messageId)) return;
  try {
    const outcome = await run(job, messageId);
    await recordActivity(messageId, job.kind, outcome, null, attempt);
  } catch (error) {
    if (!(error instanceof RetryLaterError)) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`Job ${job.kind} (${messageId}, attempt ${attempt}) failed:`, detail);
      await recordActivity(messageId, job.kind, 'failed', detail, attempt).catch(() => undefined);
    }
    throw error;
  }
}

export const consume = jobs.handler((job, meta) => runOnce(job, meta.messageId, meta.attempt));

// On your machine, enqueue() runs jobs straight away through the same code.
runLocally((job, messageId) => runOnce(job, messageId, 1));
