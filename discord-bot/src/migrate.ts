// Creates the tables. `pnpm build` runs it, and a deployment's build receives the
// database variables, so each environment is migrated before it goes live.

import { db } from './db.js';

await db.batch(
  [
    `CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      text TEXT NOT NULL,
      due_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      queue_message_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending'
    )`,
    'CREATE INDEX IF NOT EXISTS reminders_user_status ON reminders (user_id, status, due_at)',
    `CREATE TABLE IF NOT EXISTS polls (
      id TEXT PRIMARY KEY,
      question TEXT NOT NULL,
      options TEXT NOT NULL,
      author_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      closed_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS votes (
      poll_id TEXT NOT NULL REFERENCES polls (id),
      user_id TEXT NOT NULL,
      option_index INTEGER NOT NULL,
      voted_at TEXT NOT NULL,
      PRIMARY KEY (poll_id, user_id)
    )`,
    `CREATE TABLE IF NOT EXISTS ask_usage (
      user_id TEXT NOT NULL,
      day TEXT NOT NULL,
      count INTEGER NOT NULL,
      PRIMARY KEY (user_id, day)
    )`,
  ],
  'write'
);

console.log('Database is up to date.');
db.close();
