// The bot's state in the platform's SQLite database: reminders, standup updates,
// the standup channel, and a short log of the jobs the queue ran.

import { createClient } from '@libsql/client';

const url = process.env.GIGADRIVE_DATABASE_MAIN_URL;
if (!url) {
  throw new Error('GIGADRIVE_DATABASE_MAIN_URL is not set. Deployments get it from gigadrive.yaml; locally, copy .env.example to .env.');
}

export const db = createClient({ url, authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN });

export type ReminderStatus = 'pending' | 'sent' | 'cancelled';

export interface Reminder {
  id: string;
  teamId: string;
  userId: string;
  channelId: string;
  here: boolean;
  text: string;
  dueAt: Date;
  status: ReminderStatus;
  dueMessageId: string | null;
  snoozes: number;
}

function toReminder(row: Record<string, unknown>): Reminder {
  return {
    id: String(row.id),
    teamId: String(row.team_id),
    userId: String(row.user_id),
    channelId: String(row.channel_id),
    here: Number(row.here) === 1,
    text: String(row.text),
    dueAt: new Date(String(row.due_at)),
    status: String(row.status) as ReminderStatus,
    dueMessageId: row.due_message_id === null ? null : String(row.due_message_id),
    snoozes: Number(row.snoozes),
  };
}

/** Creates a reminder once: a repeated delivery of the same job finds the row it wrote. */
export async function createReminder(reminder: Omit<Reminder, 'status' | 'dueMessageId' | 'snoozes'>): Promise<Reminder> {
  await db.execute({
    sql: `INSERT INTO reminders (id, team_id, user_id, channel_id, here, text, due_at, status, snoozes, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)
          ON CONFLICT (id) DO NOTHING`,
    args: [
      reminder.id,
      reminder.teamId,
      reminder.userId,
      reminder.channelId,
      reminder.here ? 1 : 0,
      reminder.text,
      reminder.dueAt.toISOString(),
      new Date().toISOString(),
    ],
  });
  return (await getReminder(reminder.id))!;
}

export async function getReminder(id: string): Promise<Reminder | null> {
  const { rows } = await db.execute({ sql: 'SELECT * FROM reminders WHERE id = ?', args: [id] });
  return rows[0] ? toReminder(rows[0]) : null;
}

export async function pendingReminders(teamId: string, userId: string): Promise<Reminder[]> {
  const { rows } = await db.execute({
    sql: `SELECT * FROM reminders WHERE team_id = ? AND user_id = ? AND status = 'pending' ORDER BY due_at LIMIT 20`,
    args: [teamId, userId],
  });
  return rows.map(toReminder);
}

export async function scheduleReminder(id: string, dueAt: Date, dueMessageId: string, snoozes: number) {
  await db.execute({
    sql: `UPDATE reminders SET status = 'pending', due_at = ?, due_message_id = ?, snoozes = ? WHERE id = ?`,
    args: [dueAt.toISOString(), dueMessageId, snoozes, id],
  });
}

/** Moves a pending reminder to `sent` or `cancelled`. False when it was not pending any more. */
export async function settleReminder(id: string, status: 'sent' | 'cancelled'): Promise<boolean> {
  const result = await db.execute({
    sql: `UPDATE reminders SET status = ? WHERE id = ? AND status = 'pending'`,
    args: [status, id],
  });
  return result.rowsAffected === 1;
}

/** Puts a reminder back to pending when posting it failed, so the retry posts it. */
export async function reopenReminder(id: string) {
  await db.execute({ sql: `UPDATE reminders SET status = 'pending' WHERE id = ? AND status = 'sent'`, args: [id] });
}

export async function saveStandup(teamId: string, userId: string, day: string, text: string) {
  await db.execute({
    sql: `INSERT INTO standups (team_id, user_id, day, text, updated_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (team_id, user_id, day) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`,
    args: [teamId, userId, day, text, new Date().toISOString()],
  });
}

export async function standupsFor(teamId: string, day: string): Promise<{ userId: string; text: string }[]> {
  const { rows } = await db.execute({
    sql: 'SELECT user_id, text FROM standups WHERE team_id = ? AND day = ? ORDER BY updated_at',
    args: [teamId, day],
  });
  return rows.map((row) => ({ userId: String(row.user_id), text: String(row.text) }));
}

export async function setStandupChannel(teamId: string, channelId: string) {
  await db.execute({
    sql: `INSERT INTO settings (team_id, standup_channel, updated_at) VALUES (?, ?, ?)
          ON CONFLICT (team_id) DO UPDATE SET standup_channel = excluded.standup_channel, updated_at = excluded.updated_at`,
    args: [teamId, channelId, new Date().toISOString()],
  });
}

export async function standupChannels(): Promise<{ teamId: string; channelId: string }[]> {
  const { rows } = await db.execute('SELECT team_id, standup_channel FROM settings WHERE standup_channel IS NOT NULL');
  return rows.map((row) => ({ teamId: String(row.team_id), channelId: String(row.standup_channel) }));
}

export type Outcome = 'done' | 'skipped' | 'failed';

/** True when an earlier delivery of this message already finished its work. */
export async function alreadyDone(messageId: string): Promise<boolean> {
  const { rows } = await db.execute({ sql: `SELECT 1 FROM activity WHERE message_id = ? AND outcome != 'failed'`, args: [messageId] });
  return rows.length > 0;
}

export async function recordActivity(messageId: string, kind: string, outcome: Outcome, detail: string | null, attempt: number) {
  await db.execute({
    sql: `INSERT INTO activity (message_id, kind, outcome, detail, attempts, at) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (message_id) DO UPDATE SET outcome = excluded.outcome, detail = excluded.detail,
            attempts = excluded.attempts, at = excluded.at`,
    args: [messageId, kind, outcome, detail?.slice(0, 300) ?? null, attempt, new Date().toISOString()],
  });
}

export interface Activity {
  kind: string;
  outcome: Outcome;
  detail: string | null;
  attempts: number;
  at: Date;
}

export async function recentActivity(limit = 12): Promise<Activity[]> {
  const { rows } = await db.execute({ sql: 'SELECT * FROM activity ORDER BY at DESC LIMIT ?', args: [limit] });
  return rows.map((row) => ({
    kind: String(row.kind),
    outcome: String(row.outcome) as Outcome,
    detail: row.detail === null ? null : String(row.detail),
    attempts: Number(row.attempts),
    at: new Date(String(row.at)),
  }));
}

export async function counts(): Promise<{ pendingReminders: number; standupsThisWeek: number; mentionsThisWeek: number }> {
  const weekAgo = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
  const { rows } = await db.execute({
    sql: `SELECT
            (SELECT COUNT(*) FROM reminders WHERE status = 'pending') AS pending,
            (SELECT COUNT(*) FROM standups WHERE updated_at >= ?) AS standups,
            (SELECT COUNT(*) FROM activity WHERE kind = 'mention' AND outcome = 'done' AND at >= ?) AS mentions`,
    args: [weekAgo, weekAgo],
  });
  const row = rows[0];
  return {
    pendingReminders: Number(row?.pending ?? 0),
    standupsThisWeek: Number(row?.standups ?? 0),
    mentionsThisWeek: Number(row?.mentions ?? 0),
  };
}

/** Keeps the database small: sent and cancelled reminders for 30 days, standups for 90, the log for 14. */
export async function prune() {
  const daysAgo = (days: number) => new Date(Date.now() - days * 86400 * 1000).toISOString();
  await db.batch(
    [
      { sql: `DELETE FROM reminders WHERE status != 'pending' AND due_at < ?`, args: [daysAgo(30)] },
      { sql: 'DELETE FROM standups WHERE updated_at < ?', args: [daysAgo(90)] },
      { sql: 'DELETE FROM activity WHERE at < ?', args: [daysAgo(14)] },
    ],
    'write'
  );
}
