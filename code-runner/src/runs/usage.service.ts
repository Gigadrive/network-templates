import { ConflictException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { config, type Language } from '../config.js';
import { db } from '../db/client.js';

const HOUR_MS = 3_600_000;
const SIGN_IN_WINDOW_MS = 15 * 60_000;
const SIGN_IN_FAILURES_ALLOWED = 10;
/** A run older than this can no longer be running, even if its Function died before recording the end. */
const RUN_STALE_MS = (config.bootTimeoutSeconds + config.runTimeoutSeconds + 60) * 1000;

export type RunStatus = 'running' | 'exited' | 'timed_out' | 'output_limit' | 'cancelled' | 'failed';

export interface Usage {
  limit: number;
  remaining: number;
  /** When the oldest counted run leaves the one-hour window, or null when none is counted. */
  resetsAt: number | null;
}

/**
 * Rate limits kept in the SQLite database, so they hold across every instance of the Function.
 */
@Injectable()
export class UsageService {
  async usage(sessionId: string, ipHash: string): Promise<Usage> {
    const since = Date.now() - HOUR_MS;
    const { rows } = await db.execute({
      sql: `SELECT
              SUM(CASE WHEN session_id = ? THEN 1 ELSE 0 END) AS by_session,
              SUM(CASE WHEN ip_hash = ? THEN 1 ELSE 0 END) AS by_ip,
              MIN(started_at) AS oldest
            FROM runs
            WHERE started_at > ? AND (session_id = ? OR ip_hash = ?)`,
      args: [sessionId, ipHash, since, sessionId, ipHash],
    });
    const row = rows[0];
    const used = Math.max(Number(row?.by_session ?? 0), Number(row?.by_ip ?? 0));
    const oldest = row?.oldest == null ? null : Number(row.oldest);
    return {
      limit: config.runsPerHour,
      remaining: Math.max(0, config.runsPerHour - used),
      resetsAt: oldest === null ? null : oldest + HOUR_MS,
    };
  }

  /** Records a run that is about to start, or refuses it when a limit is reached. */
  async startRun(sessionId: string, ipHash: string, language: Language): Promise<string> {
    const now = Date.now();
    const { rows } = await db.execute({
      sql: `SELECT COUNT(*) AS active FROM runs WHERE session_id = ? AND status = 'running' AND started_at > ?`,
      args: [sessionId, now - RUN_STALE_MS],
    });
    if (Number(rows[0]?.active ?? 0) > 0) {
      throw new ConflictException('A run is already in progress for this session. Wait for it to finish.');
    }

    const usage = await this.usage(sessionId, ipHash);
    if (usage.remaining === 0) {
      const minutes = usage.resetsAt ? Math.max(1, Math.ceil((usage.resetsAt - now) / 60_000)) : 60;
      throw new HttpException(
        `You have used all ${usage.limit} runs for this hour. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const id = randomUUID();
    await db.batch(
      [
        {
          sql: `INSERT INTO runs (id, session_id, ip_hash, language, status, started_at) VALUES (?, ?, ?, ?, 'running', ?)`,
          args: [id, sessionId, ipHash, language, now],
        },
        // Rows older than a day no longer count toward any limit.
        { sql: 'DELETE FROM runs WHERE started_at < ?', args: [now - 24 * HOUR_MS] },
      ],
      'write',
    );
    return id;
  }

  async attachMicroVm(runId: string, microvmId: string): Promise<void> {
    await db.execute({ sql: 'UPDATE runs SET microvm_id = ? WHERE id = ?', args: [microvmId, runId] });
  }

  async finishRun(runId: string, status: RunStatus, exitCode: number | null, durationMs: number | null): Promise<void> {
    await db.execute({
      sql: 'UPDATE runs SET status = ?, exit_code = ?, duration_ms = ?, finished_at = ? WHERE id = ?',
      args: [status, exitCode, durationMs, Date.now(), runId],
    });
  }

  async signInBlocked(ipHash: string): Promise<boolean> {
    const { rows } = await db.execute({
      sql: 'SELECT COUNT(*) AS failures FROM sign_in_failures WHERE ip_hash = ? AND at > ?',
      args: [ipHash, Date.now() - SIGN_IN_WINDOW_MS],
    });
    return Number(rows[0]?.failures ?? 0) >= SIGN_IN_FAILURES_ALLOWED;
  }

  async recordSignInFailure(ipHash: string): Promise<void> {
    const now = Date.now();
    await db.batch(
      [
        { sql: 'INSERT INTO sign_in_failures (ip_hash, at) VALUES (?, ?)', args: [ipHash, now] },
        { sql: 'DELETE FROM sign_in_failures WHERE at < ?', args: [now - SIGN_IN_WINDOW_MS] },
      ],
      'write',
    );
  }
}
