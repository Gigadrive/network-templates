// Creates the delivery log tables. `pnpm build` runs it, and a deployment's build
// receives the database variables, so each environment is migrated before it goes live.

import { db } from './db.js';

await db.batch(
  [
    `CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      event_type TEXT NOT NULL,
      provider_event_id TEXT,
      size_bytes INTEGER NOT NULL,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      received_at TEXT NOT NULL,
      delivered_at TEXT
    )`,
    'CREATE INDEX IF NOT EXISTS events_received_at ON events (received_at)',
    `CREATE TABLE IF NOT EXISTS attempts (
      id INTEGER PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events (id),
      attempt INTEGER NOT NULL,
      destination TEXT NOT NULL,
      status_code INTEGER,
      ok INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      error TEXT,
      at TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS attempts_event_id ON attempts (event_id)',
    `CREATE TABLE IF NOT EXISTS test_receipts (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      event_id TEXT,
      source TEXT,
      answered_status INTEGER NOT NULL,
      signature_valid INTEGER NOT NULL,
      size_bytes INTEGER NOT NULL,
      received_at TEXT NOT NULL
    )`,
  ],
  'write'
);

console.log('Delivery log is up to date.');
db.close();
