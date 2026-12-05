import { db } from './db.ts';
import { HISTORY_DAYS, SLOW_MS, utcDay } from './checks.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

export type MonitorState = 'up' | 'degraded' | 'down' | 'pending';
export type OverallState = 'up' | 'degraded' | 'partial' | 'major' | 'pending' | 'empty';

export interface DayBar {
  day: string;
  checks: number;
  up: number;
  avgLatencyMs: number | null;
}

export interface MonitorStatus {
  id: number;
  name: string;
  state: MonitorState;
  latencyMs: number | null;
  lastCheckedAt: number | null;
  uptime: number | null;
  days: DayBar[];
}

export interface Incident {
  id: number;
  monitorName: string;
  startedAt: number;
  resolvedAt: number | null;
  failedChecks: number;
  lastError: string | null;
}

/** Everything the public status page shows, read in one round trip. */
export async function loadStatus(now = Date.now()) {
  const firstDay = utcDay(now - (HISTORY_DAYS - 1) * DAY_MS);
  const [monitorRows, dayRows, incidentRows] = await db().batch(
    [
      `SELECT m.id, m.name, m.last_checked_at, m.last_ok, m.last_latency_ms,
              EXISTS (SELECT 1 FROM incidents i WHERE i.monitor_id = m.id AND i.resolved_at IS NULL) AS has_open_incident
       FROM monitors m ORDER BY m.name COLLATE NOCASE`,
      {
        sql: 'SELECT monitor_id, day, checks, up, latency_total, latency_count FROM daily_stats WHERE day >= ?',
        args: [firstDay],
      },
      {
        sql: `SELECT i.id, m.name, i.started_at, i.resolved_at, i.failed_checks, i.last_error
              FROM incidents i JOIN monitors m ON m.id = i.monitor_id
              WHERE i.resolved_at IS NULL OR i.started_at >= ?
              ORDER BY i.resolved_at IS NULL DESC, i.started_at DESC
              LIMIT 10`,
        args: [now - HISTORY_DAYS * DAY_MS],
      },
    ],
    'read'
  );

  const byMonitorAndDay = new Map<string, DayBar>();
  for (const row of dayRows!.rows) {
    const latencyCount = Number(row.latency_count);
    byMonitorAndDay.set(`${row.monitor_id}:${row.day}`, {
      day: String(row.day),
      checks: Number(row.checks),
      up: Number(row.up),
      avgLatencyMs: latencyCount > 0 ? Math.round(Number(row.latency_total) / latencyCount) : null,
    });
  }

  const days = Array.from({ length: HISTORY_DAYS }, (_, index) =>
    utcDay(now - (HISTORY_DAYS - 1 - index) * DAY_MS)
  );

  const monitors: MonitorStatus[] = monitorRows!.rows.map((row) => {
    const id = Number(row.id);
    const bars = days.map(
      (day) => byMonitorAndDay.get(`${id}:${day}`) ?? { day, checks: 0, up: 0, avgLatencyMs: null }
    );
    const totalChecks = bars.reduce((sum, bar) => sum + bar.checks, 0);
    const totalUp = bars.reduce((sum, bar) => sum + bar.up, 0);
    const latencyMs = row.last_latency_ms === null ? null : Number(row.last_latency_ms);

    let state: MonitorState;
    if (row.last_checked_at === null) state = 'pending';
    else if (Number(row.has_open_incident)) state = 'down';
    else if (!Number(row.last_ok) || (latencyMs !== null && latencyMs >= SLOW_MS)) state = 'degraded';
    else state = 'up';

    return {
      id,
      name: String(row.name),
      state,
      latencyMs,
      lastCheckedAt: row.last_checked_at === null ? null : Number(row.last_checked_at),
      uptime: totalChecks > 0 ? totalUp / totalChecks : null,
      days: bars,
    };
  });

  const incidents: Incident[] = incidentRows!.rows.map((row) => ({
    id: Number(row.id),
    monitorName: String(row.name),
    startedAt: Number(row.started_at),
    resolvedAt: row.resolved_at === null ? null : Number(row.resolved_at),
    failedChecks: Number(row.failed_checks),
    lastError: row.last_error === null ? null : String(row.last_error),
  }));

  const checkedTimes = monitors.flatMap((monitor) => (monitor.lastCheckedAt === null ? [] : [monitor.lastCheckedAt]));

  return {
    overall: overallState(monitors),
    lastCheckedAt: checkedTimes.length > 0 ? Math.max(...checkedTimes) : null,
    monitors,
    incidents,
  };
}

function overallState(monitors: MonitorStatus[]): OverallState {
  if (monitors.length === 0) return 'empty';
  const down = monitors.filter((monitor) => monitor.state === 'down').length;
  if (down > 0) return down === monitors.length ? 'major' : 'partial';
  if (monitors.some((monitor) => monitor.state === 'degraded')) return 'degraded';
  if (monitors.every((monitor) => monitor.state === 'pending')) return 'pending';
  return 'up';
}
