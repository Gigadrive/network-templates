// Reminders, polls with their votes, and how many /ask questions each person asked today.

import { createClient, type Row } from '@libsql/client';

const url = process.env.GIGADRIVE_DATABASE_MAIN_URL;
if (!url) {
  throw new Error('GIGADRIVE_DATABASE_MAIN_URL is not set. Deployments get it from gigadrive.yaml; locally, copy .env.example to .env.');
}

export const db = createClient({ url, authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN });

// Reminders

export type ReminderStatus = 'pending' | 'sent' | 'cancelled' | 'failed';

export interface Reminder {
  id: string;
  userId: string;
  channelId: string;
  text: string;
  dueAt: Date;
  createdAt: Date;
  queueMessageId: string | null;
  status: ReminderStatus;
}

function toReminder(row: Row): Reminder {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    channelId: String(row.channel_id),
    text: String(row.text),
    dueAt: new Date(String(row.due_at)),
    createdAt: new Date(String(row.created_at)),
    queueMessageId: row.queue_message_id === null ? null : String(row.queue_message_id),
    status: String(row.status) as ReminderStatus,
  };
}

export async function createReminder(reminder: Omit<Reminder, 'queueMessageId' | 'status'>) {
  await db.execute({
    sql: 'INSERT INTO reminders (id, user_id, channel_id, text, due_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    args: [reminder.id, reminder.userId, reminder.channelId, reminder.text, reminder.dueAt.toISOString(), reminder.createdAt.toISOString()],
  });
}

export async function setReminderQueueMessage(id: string, queueMessageId: string) {
  await db.execute({ sql: 'UPDATE reminders SET queue_message_id = ? WHERE id = ?', args: [queueMessageId, id] });
}

export async function getReminder(id: string): Promise<Reminder | null> {
  const { rows } = await db.execute({ sql: 'SELECT * FROM reminders WHERE id = ?', args: [id] });
  return rows[0] ? toReminder(rows[0]) : null;
}

export async function upcomingReminders(userId: string, limit: number): Promise<Reminder[]> {
  const { rows } = await db.execute({
    sql: "SELECT * FROM reminders WHERE user_id = ? AND status = 'pending' ORDER BY due_at LIMIT ?",
    args: [userId, limit],
  });
  return rows.map(toReminder);
}

/**
 * Moves a pending reminder to its next status, and says whether this call did it. Two
 * deliveries of the same message, or a cancel racing the delivery, cannot both win.
 */
export async function settleReminder(id: string, status: Exclude<ReminderStatus, 'pending'>, userId?: string): Promise<boolean> {
  const { rowsAffected } = await db.execute({
    sql: `UPDATE reminders SET status = ? WHERE id = ? AND status = 'pending'${userId ? ' AND user_id = ?' : ''}`,
    args: userId ? [status, id, userId] : [status, id],
  });
  return rowsAffected === 1;
}

/** Records how posting a claimed reminder ended: back to pending for a retry, or failed for good. */
export async function setReminderStatus(id: string, status: 'pending' | 'failed') {
  await db.execute({ sql: 'UPDATE reminders SET status = ? WHERE id = ?', args: [status, id] });
}

// Polls

export interface Poll {
  id: string;
  question: string;
  options: string[];
  authorId: string;
  closedAt: Date | null;
}

export interface Tally {
  counts: number[];
  total: number;
}

export async function createPoll(poll: Omit<Poll, 'closedAt'>) {
  await db.execute({
    sql: 'INSERT INTO polls (id, question, options, author_id, created_at) VALUES (?, ?, ?, ?, ?)',
    args: [poll.id, poll.question, JSON.stringify(poll.options), poll.authorId, new Date().toISOString()],
  });
}

export async function getPoll(id: string): Promise<Poll | null> {
  const { rows } = await db.execute({ sql: 'SELECT * FROM polls WHERE id = ?', args: [id] });
  const row = rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    question: String(row.question),
    options: JSON.parse(String(row.options)) as string[],
    authorId: String(row.author_id),
    closedAt: row.closed_at === null ? null : new Date(String(row.closed_at)),
  };
}

/**
 * Pressing an answer votes for it; pressing the answer you already chose takes the vote
 * back; pressing another one moves it. One vote per person, whatever the order of clicks.
 */
export async function toggleVote(pollId: string, userId: string, optionIndex: number) {
  await db.batch(
    [
      {
        sql: 'DELETE FROM votes WHERE poll_id = ? AND user_id = ? AND option_index = ?',
        args: [pollId, userId, optionIndex],
      },
      {
        // Runs only when the delete above removed nothing, so a second press retracts.
        sql: `INSERT INTO votes (poll_id, user_id, option_index, voted_at)
              SELECT ?, ?, ?, ? WHERE changes() = 0
              ON CONFLICT (poll_id, user_id) DO UPDATE SET option_index = excluded.option_index, voted_at = excluded.voted_at`,
        args: [pollId, userId, optionIndex, new Date().toISOString()],
      },
    ],
    'write'
  );
}

export async function tally(poll: Poll): Promise<Tally> {
  const { rows } = await db.execute({
    sql: 'SELECT option_index, COUNT(*) AS votes FROM votes WHERE poll_id = ? GROUP BY option_index',
    args: [poll.id],
  });
  const counts = poll.options.map(() => 0);
  for (const row of rows) {
    const index = Number(row.option_index);
    if (index >= 0 && index < counts.length) counts[index] = Number(row.votes);
  }
  return { counts, total: counts.reduce((sum, n) => sum + n, 0) };
}

export async function closePoll(id: string) {
  await db.execute({ sql: 'UPDATE polls SET closed_at = ? WHERE id = ? AND closed_at IS NULL', args: [new Date().toISOString(), id] });
}

// /ask allowance

/** Counts one question against today's allowance, and says whether there was room for it. */
export async function takeAskAllowance(userId: string, limit: number): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  const { rows } = await db.execute({
    sql: `INSERT INTO ask_usage (user_id, day, count) VALUES (?, ?, 1)
          ON CONFLICT (user_id, day) DO UPDATE SET count = count + 1 WHERE count < ?
          RETURNING count`,
    args: [userId, day, limit],
  });
  return rows.length === 1;
}
