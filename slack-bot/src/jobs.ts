// Every piece of work the bot does goes through one queue, `slack`. The Slack
// endpoints only verify, enqueue and answer; the queue then pushes each job to
// /queues/slack, where it runs with the bot token and with retries.

import { queue, type QueueSendOptions } from '@gigadrive/sdk';
import { config, QUEUE_NAME } from './config.js';

/** Who ran a command, and where Slack wants the answer. */
export interface Origin {
  teamId: string;
  userId: string;
  channelId: string;
  /** Answers the person privately; valid for 30 minutes and five uses. */
  responseUrl: string;
}

export type Job =
  // Events API
  | { kind: 'mention'; teamId: string; channelId: string; userId: string; text: string; ts: string; threadTs: string | null }
  // /later
  | { kind: 'later.create'; origin: Origin; dueAt: string; text: string; here: boolean }
  | { kind: 'later.list'; origin: Origin }
  | { kind: 'later.due'; reminderId: string }
  | { kind: 'later.cancel'; origin: Origin; reminderId: string }
  | { kind: 'later.snooze'; origin: Origin; reminderId: string; minutes: number }
  // /standup
  | { kind: 'standup.save'; origin: Origin; text: string }
  | { kind: 'standup.show'; origin: Origin }
  | { kind: 'standup.channel'; origin: Origin }
  // Schedules in gigadrive.yaml
  | { kind: 'standup.nudge' }
  | { kind: 'standup.digest' }
  | { kind: 'prune' };

export type JobKind = Job['kind'];

const KINDS = new Set<string>([
  'mention',
  'later.create',
  'later.list',
  'later.due',
  'later.cancel',
  'later.snooze',
  'standup.save',
  'standup.show',
  'standup.channel',
  'standup.nudge',
  'standup.digest',
  'prune',
]);

/** A payload with an unknown kind is dead-lettered by the SDK, since retrying cannot fix it. */
function validate(payload: unknown): Job {
  if (typeof payload !== 'object' || payload === null || !KINDS.has(String((payload as { kind?: unknown }).kind))) {
    throw new Error('Not a job this bot knows.');
  }
  return payload as Job;
}

export const jobs = queue<Job>(QUEUE_NAME, { validate });

export interface Enqueued {
  messageId: string;
  deduplicated: boolean;
}

type Runner = (job: Job, messageId: string) => Promise<void>;
let localRunner: Runner | undefined;

/** Local development only: the consumer registers itself so jobs can run without a queue. */
export function runLocally(runner: Runner) {
  localRunner = runner;
}

/**
 * Sends a job to the queue. On your machine there is no queue to push it back, so
 * the job runs in this process once the current request has answered, after its
 * delay, without retries.
 */
export async function enqueue(job: Job, options: QueueSendOptions = {}): Promise<Enqueued> {
  if (config.onPlatform) {
    const sent = await jobs.send(job, options);
    return { messageId: sent.messageId, deduplicated: sent.deduplicated };
  }
  const messageId = `local-${crypto.randomUUID()}`;
  const at = options.at ? new Date(options.at).getTime() : Date.now();
  setTimeout(() => {
    localRunner?.(job, messageId).catch((error: unknown) => console.error(`Job ${job.kind} failed:`, error));
  }, Math.max(0, at - Date.now()));
  return { messageId, deduplicated: false };
}

/** Removes a scheduled job before it runs. A job that already ran or never existed is fine. */
export async function cancelJob(messageId: string) {
  if (!config.onPlatform || messageId.startsWith('local-')) return;
  try {
    await jobs.cancel(messageId);
  } catch (error) {
    const status = (error as { status?: number }).status;
    // 404: already delivered or gone. 400: being delivered right now; the job itself checks the reminder's state.
    if (status !== 404 && status !== 400) throw error;
  }
}
