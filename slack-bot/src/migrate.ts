// Creates the tables. `pnpm build` runs it, and a deployment's build receives the
// database variables, so each environment is migrated before it goes live.

import { db } from './db.js';

await db.batch(
  [
    `CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      here INTEGER NOT NULL,
      text TEXT NOT NULL,
      due_at TEXT NOT NULL,
      status TEXT NOT NULL,
      due_message_id TEXT,
      snoozes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS reminders_owner ON reminders (team_id, user_id, status, due_at)',
    `CREATE TABLE IF NOT EXISTS standups (
      team_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      day TEXT NOT NULL,
      text TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (team_id, user_id, day)
    )`,
    `CREATE TABLE IF NOT EXISTS settings (
      team_id TEXT PRIMARY KEY,
      standup_channel TEXT,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS activity (
      message_id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      outcome TEXT NOT NULL,
      detail TEXT,
      attempts INTEGER NOT NULL,
      at TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS activity_at ON activity (at)',
  ],
  'write'
);

console.log('Database is up to date.');
db.close();
