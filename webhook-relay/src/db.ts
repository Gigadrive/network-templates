// The delivery log: one row per accepted event, one per attempt to reach a destination.
// The queue owns delivery; this table only records what happened, for the dashboard.

import { createClient, type Row } from '@libsql/client';

const url = process.env.GIGADRIVE_DATABASE_MAIN_URL;
if (!url) {
  throw new Error('GIGADRIVE_DATABASE_MAIN_URL is not set. Deployments get it from gigadrive.yaml; locally, copy .env.example to .env.');
}

export const db = createClient({ url, authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN });

export type EventStatus = 'queued' | 'delivered' | 'retrying' | 'dead';

export interface EventRecord {
  id: string;
  source: string;
  eventType: string;
  providerEventId: string | null;
  sizeBytes: number;
  status: EventStatus;
  attempts: number;
  lastError: string | null;
  receivedAt: string;
  deliveredAt: string | null;
}

export interface AttemptRecord {
  eventId: string;
  attempt: number;
  destination: string;
  statusCode: number | null;
  ok: boolean;
  durationMs: number;
  error: string | null;
  at: string;
}

const str = (value: unknown) => (value === null || value === undefined ? null : String(value));

function toEvent(row: Row): EventRecord {
  return {
    id: String(row.id),
    source: String(row.source),
    eventType: String(row.event_type),
    providerEventId: str(row.provider_event_id),
    sizeBytes: Number(row.size_bytes),
    status: String(row.status) as EventStatus,
    attempts: Number(row.attempts),
    lastError: str(row.last_error),
    receivedAt: String(row.received_at),
    deliveredAt: str(row.delivered_at),
  };
}

/** Records an accepted event. A row the consumer already wrote, because it was faster, is left alone. */
export async function recordQueued(event: Omit<EventRecord, 'status' | 'attempts' | 'lastError' | 'deliveredAt'>) {
  await db.execute({
    sql: `INSERT INTO events (id, source, event_type, provider_event_id, size_bytes, status, attempts, received_at)
          VALUES (?, ?, ?, ?, ?, 'queued', 0, ?)
          ON CONFLICT (id) DO NOTHING`,
    args: [event.id, event.source, event.eventType, event.providerEventId, event.sizeBytes, event.receivedAt],
  });
}

/** Destinations that already accepted this event, so a retry does not send it to them twice. */
export async function deliveredDestinations(eventId: string): Promise<Set<string>> {
  const { rows } = await db.execute({
    sql: 'SELECT DISTINCT destination FROM attempts WHERE event_id = ? AND ok = 1',
    args: [eventId],
  });
  return new Set(rows.map((row) => String(row.destination)));
}

/** Writes the outcome of one delivery: the event's new state and one row per destination tried. */
export async function recordDelivery(
  event: Omit<EventRecord, 'deliveredAt'>,
  attempts: AttemptRecord[]
) {
  const deliveredAt = event.status === 'delivered' ? new Date().toISOString() : null;
  await db.batch(
    [
      {
        sql: `INSERT INTO events (id, source, event_type, provider_event_id, size_bytes, status, attempts, last_error, received_at, delivered_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT (id) DO UPDATE SET status = excluded.status, attempts = excluded.attempts,
                last_error = excluded.last_error, delivered_at = excluded.delivered_at`,
        args: [
          event.id,
          event.source,
          event.eventType,
          event.providerEventId,
          event.sizeBytes,
          event.status,
          event.attempts,
          event.lastError,
          event.receivedAt,
          deliveredAt,
        ],
      },
      ...attempts.map((attempt) => ({
        sql: `INSERT INTO attempts (event_id, attempt, destination, status_code, ok, duration_ms, error, at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          attempt.eventId,
          attempt.attempt,
          attempt.destination,
          attempt.statusCode,
          attempt.ok ? 1 : 0,
          attempt.durationMs,
          attempt.error,
          attempt.at,
        ],
      })),
    ],
    'write'
  );
}

/** Marks failing events as queued again, just before they are sent back to the queue. */
export async function markRequeued(ids: string[]) {
  // Only rows that are still failing: one already delivered stays delivered.
  for (let start = 0; start < ids.length; start += 100) {
    const chunk = ids.slice(start, start + 100);
    await db.execute({
      sql: `UPDATE events SET status = 'queued' WHERE status IN ('dead', 'retrying') AND id IN (${chunk.map(() => '?').join(', ')})`,
      args: chunk,
    });
  }
}

export async function recentEvents(limit = 50): Promise<{ events: EventRecord[]; attempts: Map<string, AttemptRecord[]> }> {
  const { rows } = await db.execute({ sql: 'SELECT * FROM events ORDER BY received_at DESC LIMIT ?', args: [limit] });
  const events = rows.map(toEvent);
  const attempts = new Map<string, AttemptRecord[]>();
  if (events.length > 0) {
    const result = await db.execute({
      sql: `SELECT * FROM attempts WHERE event_id IN (${events.map(() => '?').join(', ')}) ORDER BY id`,
      args: events.map((event) => event.id),
    });
    for (const row of result.rows) {
      const attempt: AttemptRecord = {
        eventId: String(row.event_id),
        attempt: Number(row.attempt),
        destination: String(row.destination),
        statusCode: row.status_code === null ? null : Number(row.status_code),
        ok: Number(row.ok) === 1,
        durationMs: Number(row.duration_ms),
        error: str(row.error),
        at: String(row.at),
      };
      attempts.set(attempt.eventId, [...(attempts.get(attempt.eventId) ?? []), attempt]);
    }
  }
  return { events, attempts };
}

export async function stats(since: string) {
  const { rows } = await db.execute({
    sql: `SELECT
            COUNT(*) AS received,
            COALESCE(SUM(status = 'delivered'), 0) AS delivered,
            COALESCE(SUM(status IN ('queued', 'retrying')), 0) AS pending
          FROM events WHERE received_at >= ?`,
    args: [since],
  });
  const row = rows[0];
  return { received: Number(row?.received ?? 0), delivered: Number(row?.delivered ?? 0), pending: Number(row?.pending ?? 0) };
}

/** Keeps the log to the last 30 days. */
export async function prune() {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  await db.batch(
    [
      { sql: 'DELETE FROM attempts WHERE event_id IN (SELECT id FROM events WHERE received_at < ?)', args: [cutoff] },
      { sql: 'DELETE FROM events WHERE received_at < ?', args: [cutoff] },
    ],
    'write'
  );
}

/** The built-in test destination keeps its last 200 receipts. */
export async function recordReceipt(receipt: { name: string; eventId: string | null; source: string | null; status: number; signed: boolean; sizeBytes: number }) {
  await db.batch(
    [
      {
        sql: 'INSERT INTO test_receipts (name, event_id, source, answered_status, signature_valid, size_bytes, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [receipt.name, receipt.eventId, receipt.source, receipt.status, receipt.signed ? 1 : 0, receipt.sizeBytes, new Date().toISOString()],
      },
      { sql: 'DELETE FROM test_receipts WHERE id <= (SELECT MAX(id) - 200 FROM test_receipts)', args: [] },
    ],
    'write'
  );
}

export async function receipts(name: string) {
  const { rows } = await db.execute({
    sql: 'SELECT event_id, source, answered_status, signature_valid, size_bytes, received_at FROM test_receipts WHERE name = ? ORDER BY id DESC LIMIT 50',
    args: [name],
  });
  return rows.map((row) => ({
    eventId: str(row.event_id),
    source: str(row.source),
    answeredStatus: Number(row.answered_status),
    signatureValid: Number(row.signature_valid) === 1,
    sizeBytes: Number(row.size_bytes),
    receivedAt: String(row.received_at),
  }));
}
