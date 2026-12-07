// /later: a reminder is a row in the database plus one delayed queue message that
// comes due at the reminder's time. Cancelling deletes that message; snoozing
// sends a new one. No timers, no polling, nothing running in between.

import { config } from './config.js';
import { createReminder, getReminder, pendingReminders, reopenReminder, scheduleReminder, settleReminder, type Reminder } from './db.js';
import { cancelJob, enqueue, type Job, type Origin } from './jobs.js';
import { button, context, escape, postMessage, respond, section, slackDate, type Block } from './slack.js';
import { formatWhen } from './when.js';

type JobOf<K extends Job['kind']> = Extract<Job, { kind: K }>;

const when = (instant: Date) => slackDate(instant, formatWhen(instant, config.timeZone));

/** Sends the delayed message that delivers the reminder, once per reminder and snooze. */
async function scheduleDue(reminder: Reminder, dueAt: Date, snoozes: number) {
  const sent = await enqueue(
    { kind: 'later.due', reminderId: reminder.id },
    // A repeated delivery of the job that schedules this gets the first message back.
    { at: dueAt, deduplicationKey: `reminder:${reminder.id}:${snoozes}` }
  );
  await scheduleReminder(reminder.id, dueAt, sent.messageId, snoozes);
}

function confirmation(reminder: Reminder, dueAt: Date): Block[] {
  const where = reminder.here ? 'this channel' : 'you';
  return [
    section(`I will remind ${where} ${when(dueAt)}:\n>${escape(reminder.text)}`),
    { type: 'actions', elements: [button('Cancel', 'later.cancel', reminder.id)] },
  ];
}

/** The create job's message id is the reminder's id, so a repeated delivery finds its own row. */
export async function createLater(job: JobOf<'later.create'>, messageId: string) {
  const dueAt = new Date(job.dueAt);
  const reminder = await createReminder({
    id: messageId,
    teamId: job.origin.teamId,
    userId: job.origin.userId,
    channelId: job.origin.channelId,
    here: job.here,
    text: job.text,
    dueAt,
  });
  if (!reminder.dueMessageId) await scheduleDue(reminder, dueAt, 0);
  await respond(job.origin.responseUrl, { text: `Reminder set for ${formatWhen(dueAt, config.timeZone)}.`, blocks: confirmation(reminder, dueAt) });
}

export async function deliverLater(job: JobOf<'later.due'>, messageId: string): Promise<'done' | 'skipped'> {
  const reminder = await getReminder(job.reminderId);
  // Cancelled, already sent, or replaced by a snooze since this message was scheduled.
  if (!reminder || reminder.status !== 'pending' || reminder.dueMessageId !== messageId) return 'skipped';
  if (!(await settleReminder(reminder.id, 'sent'))) return 'skipped';

  const heading = reminder.here ? `Reminder from <@${reminder.userId}>` : 'Reminder';
  try {
    await postMessage(reminder.here ? reminder.channelId : reminder.userId, {
      text: `${heading}: ${reminder.text}`,
      blocks: [
        section(`*${heading}*\n${escape(reminder.text)}`),
        {
          type: 'actions',
          elements: [button('Snooze 15 min', 'later.snooze.15', reminder.id), button('Snooze 1 hour', 'later.snooze.60', reminder.id)],
        },
      ],
    });
  } catch (error) {
    // Hand it back to the retry: the next delivery finds it pending again.
    await reopenReminder(reminder.id);
    throw error;
  }
  return 'done';
}

export async function listLater(job: JobOf<'later.list'>) {
  const reminders = await pendingReminders(job.origin.teamId, job.origin.userId);
  if (reminders.length === 0) {
    await respond(job.origin.responseUrl, { text: 'You have no reminders coming up. Set one with `/later in 30m check the deploy`.' });
    return;
  }
  await respond(job.origin.responseUrl, {
    text: reminders.length === 1 ? '1 reminder coming up.' : `${reminders.length} reminders coming up.`,
    blocks: [
      section(`*Coming up* (${reminders.length})`),
      ...reminders.map((reminder) => ({
        ...section(`${when(reminder.dueAt)}${reminder.here ? ' in <#' + reminder.channelId + '>' : ''}\n${escape(reminder.text)}`),
        accessory: button('Cancel', 'later.cancel', reminder.id),
      })),
    ],
  });
}

async function ownReminder(origin: Origin, reminderId: string): Promise<Reminder | null> {
  const reminder = await getReminder(reminderId);
  if (!reminder || reminder.teamId !== origin.teamId) {
    await respond(origin.responseUrl, { text: 'That reminder no longer exists.' });
    return null;
  }
  if (reminder.userId !== origin.userId) {
    await respond(origin.responseUrl, { text: `Only <@${reminder.userId}>, who set this reminder, can change it.` });
    return null;
  }
  return reminder;
}

export async function cancelLater(job: JobOf<'later.cancel'>) {
  const reminder = await ownReminder(job.origin, job.reminderId);
  if (!reminder) return;
  if (await settleReminder(reminder.id, 'cancelled')) {
    if (reminder.dueMessageId) await cancelJob(reminder.dueMessageId);
    await respond(job.origin.responseUrl, {
      replaceOriginal: true,
      text: 'Reminder cancelled.',
      blocks: [context(`Cancelled: ~${escape(reminder.text)}~`)],
    });
    return;
  }
  await respond(job.origin.responseUrl, { text: reminder.status === 'sent' ? 'That reminder has already gone out.' : 'That reminder is already cancelled.' });
}

export async function snoozeLater(job: JobOf<'later.snooze'>) {
  const reminder = await ownReminder(job.origin, job.reminderId);
  if (!reminder) return;
  if (reminder.status !== 'sent') {
    await respond(job.origin.responseUrl, {
      text: reminder.status === 'pending' ? `Already snoozed until ${formatWhen(reminder.dueAt, config.timeZone)}.` : 'That reminder is cancelled.',
    });
    return;
  }
  const dueAt = new Date(Date.now() + job.minutes * 60_000);
  await scheduleDue(reminder, dueAt, reminder.snoozes + 1);
  const heading = reminder.here ? `Reminder from <@${reminder.userId}>` : 'Reminder';
  await respond(job.origin.responseUrl, {
    replaceOriginal: true,
    text: `${heading}: ${reminder.text}`,
    blocks: [section(`*${heading}*\n${escape(reminder.text)}`), context(`Snoozed until ${when(dueAt)}`)],
  });
}
