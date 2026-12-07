// The two queues behind the bot. Inside a deployment the SDK sends with the
// Function's own credential, so no API key is needed for them.
//
//   reminders  one delayed message per reminder, delivered when it is due
//   answers    one message per /ask, delivered at once and answered off the 3-second clock

import { queue } from '@gigadrive/sdk';
import { config } from './config.js';

export interface ReminderJob {
  reminderId: string;
}

export interface AnswerJob {
  applicationId: string;
  /** The interaction token: it lets the consumer edit the "thinking" message for 15 minutes. */
  interactionToken: string;
  userId: string;
  question: string;
  askedAt: string;
}

/** The queues declared in gigadrive.yaml, and the paths their messages are pushed to. */
export const reminders = queue<ReminderJob>('reminders');
export const answers = queue<AnswerJob>('answers');
export const REMINDERS_CONSUMER_PATH = '/queues/reminders';
export const ANSWERS_CONSUMER_PATH = '/queues/answers';

// Local development: there is no queue to push messages back, so jobs run in this
// process, reminders on a timer that ends when the dev server stops.
const localTimers = new Map<string, NodeJS.Timeout>();

/** Schedules a reminder and returns the queue message ID that cancels it. */
export async function scheduleReminder(job: ReminderJob, dueAt: Date, run: (job: ReminderJob) => Promise<void>): Promise<string> {
  if (config.onPlatform) {
    const sent = await reminders.send(job, { at: dueAt, deduplicationKey: `reminder:${job.reminderId}` });
    return sent.messageId;
  }
  const id = `local-${job.reminderId}`;
  // setTimeout holds at most about 24 days; a local reminder further out never fires.
  const delay = Math.min(dueAt.getTime() - Date.now(), 2 ** 31 - 1);
  localTimers.set(id, setTimeout(() => void run(job).catch(console.error), delay));
  return id;
}

export async function cancelScheduledReminder(messageId: string) {
  if (!config.onPlatform) {
    clearTimeout(localTimers.get(messageId));
    localTimers.delete(messageId);
    return;
  }
  await reminders.cancel(messageId);
}

export async function queueAnswer(job: AnswerJob, run: (job: AnswerJob) => Promise<void>) {
  if (config.onPlatform) {
    await answers.send(job);
    return;
  }
  setTimeout(() => void run(job).catch(console.error), 0);
}
