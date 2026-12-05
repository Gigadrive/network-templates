import type { InStatement } from '@libsql/client';
import { assertPublicUrl, BlockedUrlError } from './url-guard.ts';
import { db } from './db.ts';

/** A check that gets no response headers within this time counts as a failure. */
export const CHECK_TIMEOUT_MS = 10_000;
/** A successful check slower than this marks the monitor as degraded. */
export const SLOW_MS = 2_000;
/** Failed checks in a row that open an incident. One failure alone only marks the monitor degraded. */
export const INCIDENT_AFTER_FAILURES = 2;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Raw checks are kept this long; the daily aggregates and incidents stay for HISTORY_DAYS. */
const RAW_CHECK_DAYS = 7;
export const HISTORY_DAYS = 90;

interface Monitor {
  id: number;
  url: string;
  expectedStatus: number;
}

interface CheckResult {
  checkedAt: number;
  ok: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  error: string | null;
}

/** The UTC day of a timestamp, as YYYY-MM-DD. Daily aggregates and the uptime bars use UTC days. */
export function utcDay(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

/**
 * Checks every monitor once, in parallel, and records the results. `runId` is the queue message id,
 * so when the platform delivers the same message twice each monitor's result is recorded once.
 */
export async function runChecks(runId: string): Promise<{ checked: number; failed: number }> {
  const { rows } = await db().execute('SELECT id, url, expected_status FROM monitors ORDER BY id');
  const monitors: Monitor[] = rows.map((row) => ({
    id: Number(row.id),
    url: String(row.url),
    expectedStatus: Number(row.expected_status),
  }));

  const results = await Promise.all(monitors.map((monitor) => probe(monitor)));

  // One monitor at a time: each write is a short transaction, and SQLite runs writes one by one anyway.
  for (const [index, monitor] of monitors.entries()) {
    await record(monitor, runId, results[index]!);
  }

  return { checked: monitors.length, failed: results.filter((result) => !result.ok).length };
}

/** Redirects followed before a check gives up. */
const MAX_REDIRECTS = 5;

/**
 * Requests the URL and compares the final status with the expected one. Redirects are followed by
 * hand so every hop passes the same address check as the first, unless the monitor expects a
 * redirect status itself. Latency runs from the first request to the last response's headers.
 */
async function probe(monitor: Monitor): Promise<CheckResult> {
  const checkedAt = Date.now();
  const started = performance.now();
  const signal = AbortSignal.timeout(CHECK_TIMEOUT_MS);
  const followRedirects = monitor.expectedStatus < 300 || monitor.expectedStatus > 399;
  try {
    let url = new URL(monitor.url);
    for (let hop = 0; ; hop++) {
      await assertPublicUrl(url);
      const response = await fetch(url, {
        redirect: 'manual',
        signal,
        headers: { 'user-agent': 'uptime-monitor (Gigadrive Network template)' },
      });
      // Only the status matters, so stop downloading the body.
      await response.body?.cancel().catch(() => undefined);
      const location = response.headers.get('location');
      if (followRedirects && response.status >= 300 && response.status < 400 && location) {
        if (hop === MAX_REDIRECTS) throw new BlockedUrlError(`More than ${MAX_REDIRECTS} redirects`);
        url = new URL(location, url);
        continue;
      }
      const latencyMs = Math.round(performance.now() - started);
      const ok = response.status === monitor.expectedStatus;
      return {
        checkedAt,
        ok,
        statusCode: response.status,
        latencyMs,
        error: ok ? null : `Expected HTTP ${monitor.expectedStatus}, got ${response.status}`,
      };
    }
  } catch (error) {
    return { checkedAt, ok: false, statusCode: null, latencyMs: null, error: describeFailure(error) };
  }
}

/** Turns a fetch failure into a sentence a person can act on. */
function describeFailure(error: unknown): string {
  if (error instanceof BlockedUrlError) return error.message;
  if (error instanceof Error && error.name === 'TimeoutError') {
    return `No response within ${CHECK_TIMEOUT_MS / 1000} s`;
  }
  // DNS lookups report the code on the error itself, fetch on its cause.
  const source = error instanceof Error && 'code' in error ? error : error instanceof Error ? error.cause : undefined;
  const code = source && typeof source === 'object' && 'code' in source ? String(source.code) : undefined;
  switch (code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
    case 'ENODATA':
      return 'DNS lookup failed';
    case 'ECONNREFUSED':
      return 'Connection refused';
    case 'ECONNRESET':
      return 'Connection reset';
    case 'UND_ERR_CONNECT_TIMEOUT':
      return 'Connection timed out';
    case undefined:
      return error instanceof Error ? error.message : String(error);
    default:
      return code.startsWith('CERT_') || code.includes('TLS') || code.includes('SSL')
        ? `TLS error (${code})`
        : `Request failed (${code})`;
  }
}

/**
 * Writes one result and everything derived from it in one transaction, so either all of it lands
 * or none of it does, and a retried delivery can write it again.
 */
async function record(monitor: Monitor, runId: string, result: CheckResult): Promise<void> {
  const ok = result.ok ? 1 : 0;
  const tx = await db().transaction('write');
  try {
    // Selecting from monitors skips a monitor that was removed while its check was running.
    const inserted = await tx.execute({
      sql: `INSERT OR IGNORE INTO checks (monitor_id, run_id, checked_at, ok, status_code, latency_ms, error)
            SELECT id, ?, ?, ?, ?, ?, ? FROM monitors WHERE id = ?`,
      args: [runId, result.checkedAt, ok, result.statusCode, result.latencyMs, result.error, monitor.id],
    });
    // No row: an earlier delivery of this run already committed this monitor's result.
    if (inserted.rowsAffected > 0) await tx.batch(derivedWrites(monitor, result, ok));
    await tx.commit();
  } catch (error) {
    await tx.rollback().catch(() => undefined);
    throw error;
  } finally {
    tx.close();
  }
}

/** The daily aggregate, the monitor's latest state and its incident, updated for one new result. */
function derivedWrites(monitor: Monitor, result: CheckResult, ok: number): InStatement[] {
  return [
    {
      sql: `INSERT INTO daily_stats (monitor_id, day, checks, up, latency_total, latency_count)
            VALUES (?, ?, 1, ?, ?, ?)
            ON CONFLICT (monitor_id, day) DO UPDATE SET
              checks = checks + 1,
              up = up + excluded.up,
              latency_total = latency_total + excluded.latency_total,
              latency_count = latency_count + excluded.latency_count`,
      args: [monitor.id, utcDay(result.checkedAt), ok, result.latencyMs ?? 0, result.latencyMs === null ? 0 : 1],
    },
    {
      // SQLite evaluates every SET expression against the row as it was, so first_failure_at
      // sees the old consecutive_failures.
      sql: `UPDATE monitors SET
              last_checked_at = :at,
              last_ok = :ok,
              last_status_code = :status,
              last_latency_ms = :latency,
              last_error = :error,
              first_failure_at = CASE WHEN :ok = 1 THEN NULL
                                      WHEN consecutive_failures = 0 THEN :at
                                      ELSE first_failure_at END,
              consecutive_failures = CASE WHEN :ok = 1 THEN 0 ELSE consecutive_failures + 1 END
            WHERE id = :id`,
      args: {
        at: result.checkedAt,
        ok,
        status: result.statusCode,
        latency: result.latencyMs,
        error: result.error,
        id: monitor.id,
      },
    },
    {
      // Still failing: keep the open incident's count and latest error current.
      sql: `UPDATE incidents SET
              failed_checks = (SELECT consecutive_failures FROM monitors WHERE id = :id),
              last_error = :error
            WHERE monitor_id = :id AND resolved_at IS NULL AND :ok = 0`,
      args: { id: monitor.id, error: result.error, ok },
    },
    {
      // Enough failures in a row and nothing open yet: open an incident from the first failure.
      sql: `INSERT INTO incidents (monitor_id, started_at, failed_checks, last_error)
            SELECT id, first_failure_at, consecutive_failures, last_error FROM monitors
            WHERE id = :id AND consecutive_failures >= :threshold
              AND NOT EXISTS (SELECT 1 FROM incidents WHERE monitor_id = :id AND resolved_at IS NULL)`,
      args: { id: monitor.id, threshold: INCIDENT_AFTER_FAILURES },
    },
    {
      sql: 'UPDATE incidents SET resolved_at = :at WHERE monitor_id = :id AND resolved_at IS NULL AND :ok = 1',
      args: { at: result.checkedAt, id: monitor.id, ok },
    },
  ];
}

/** Keeps the history bounded: raw checks for a week, daily aggregates and incidents for 90 days. */
export async function prune(now = Date.now()): Promise<void> {
  await db().batch(
    [
      { sql: 'DELETE FROM checks WHERE checked_at < ?', args: [now - RAW_CHECK_DAYS * DAY_MS] },
      { sql: 'DELETE FROM daily_stats WHERE day < ?', args: [utcDay(now - (HISTORY_DAYS - 1) * DAY_MS)] },
      {
        sql: 'DELETE FROM incidents WHERE resolved_at IS NOT NULL AND resolved_at < ?',
        args: [now - HISTORY_DAYS * DAY_MS],
      },
    ],
    'write'
  );
}
