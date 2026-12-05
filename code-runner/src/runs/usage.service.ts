import { ConflictException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { config, type Language } from '../config.js';
import { db } from '../db/client.js';

const HOUR_MS = 3_600_000;
const SIGN_IN_WINDOW_MS = 15 * 60_000;
const SIGN_IN_ATTEMPTS_ALLOWED = 10;
/** Runs in progress at once from one address, across all its sessions. */
const RUNNING_PER_ADDRESS = 2;
/** A run older than this can no longer be running, even if its Function died before recording the end. */
const RUN_STALE_MS = (config.bootTimeoutSeconds + config.runTimeoutSeconds + 60) * 1000;

/** `not_started` is a run that never got a microVM; it does not count toward the hourly limit. */
export type RunStatus = 'running' | 'exited' | 'timed_out' | 'output_limit' | 'cancelled' | 'failed' | 'not_started';

export interface Usage {
  limit: number;
  remaining: number;
  /** When the oldest counted run leaves the one-hour window, or null when none is counted. */
  resetsAt: number | null;
}

/**
 * Rate limits kept in the SQLite database, so they hold across every instance of the Function.
 * Each check and the write it guards are one statement, so parallel requests cannot overshoot.
 */
@Injectable()
export class UsageService {
  async usage(sessionId: string, ipHash: string): Promise<Usage> {
    const { rows } = await db.execute({
      sql: `SELECT
              SUM(CASE WHEN session_id = ? THEN 1 ELSE 0 END) AS by_session,
              SUM(CASE WHEN ip_hash = ? THEN 1 ELSE 0 END) AS by_ip,
              MIN(started_at) AS oldest
            FROM runs
            WHERE started_at > ? AND status != 'not_started' AND (session_id = ? OR ip_hash = ?)`,
      args: [sessionId, ipHash, Date.now() - HOUR_MS, sessionId, ipHash],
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
    const since = now - HOUR_MS;
    const id = randomUUID();

    let inserted: number;
    try {
      const results = await db.batch(
        [
          // A run whose Function died without recording its end no longer holds a slot.
          { sql: `UPDATE runs SET status = 'failed' WHERE status = 'running' AND started_at < ?`, args: [now - RUN_STALE_MS] },
          {
            // The unique index on running runs refuses a second one for the same session.
            sql: `INSERT INTO runs (id, session_id, ip_hash, language, status, started_at)
                  SELECT ?, ?, ?, ?, 'running', ?
                  WHERE (SELECT COUNT(*) FROM runs WHERE session_id = ? AND started_at > ? AND status != 'not_started') < ?
                    AND (SELECT COUNT(*) FROM runs WHERE ip_hash = ? AND started_at > ? AND status != 'not_started') < ?
                    AND (SELECT COUNT(*) FROM runs WHERE ip_hash = ? AND status = 'running') < ?`,
            args: [
              id, sessionId, ipHash, language, now,
              sessionId, since, config.runsPerHour,
              ipHash, since, config.runsPerHour,
              ipHash, RUNNING_PER_ADDRESS,
            ],
          },
          // Rows older than a day no longer count toward any limit.
          { sql: 'DELETE FROM runs WHERE started_at < ?', args: [now - 24 * HOUR_MS] },
        ],
        'write',
      );
      inserted = results[1]?.rowsAffected ?? 0;
    } catch (error) {
      if (String((error as { code?: unknown }).code ?? error).includes('CONSTRAINT')) {
        throw new ConflictException('A run is already in progress for this session. Wait for it to finish.');
      }
      throw error;
    }
    if (inserted === 1) return id;

    // Refused: read the counts again only to say which limit was reached.
    const usage = await this.usage(sessionId, ipHash);
    if (usage.remaining > 0) {
      throw new HttpException(
        `${RUNNING_PER_ADDRESS} runs are already in progress from your network. Wait for one to finish.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const minutes = usage.resetsAt ? Math.max(1, Math.ceil((usage.resetsAt - now) / 60_000)) : 60;
    throw new HttpException(
      `You have used all ${usage.limit} runs for this hour. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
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

  /**
   * Records a sign-in attempt as a failure and counts the attempts in the same transaction.
   * `blocked` is true when this attempt is over the limit.
   */
  async recordSignInAttempt(ipHash: string): Promise<{ id: bigint; blocked: boolean }> {
    const now = Date.now();
    const [, insert, count] = await db.batch(
      [
        { sql: 'DELETE FROM sign_in_failures WHERE at < ?', args: [now - SIGN_IN_WINDOW_MS] },
        { sql: 'INSERT INTO sign_in_failures (ip_hash, at) VALUES (?, ?)', args: [ipHash, now] },
        { sql: 'SELECT COUNT(*) AS attempts FROM sign_in_failures WHERE ip_hash = ?', args: [ipHash] },
      ],
      'write',
    );
    return {
      id: insert?.lastInsertRowid ?? 0n,
      blocked: Number(count?.rows[0]?.attempts ?? 0) > SIGN_IN_ATTEMPTS_ALLOWED,
    };
  }

  /** A right password does not count against the address. */
  async forgetSignInAttempt(id: bigint): Promise<void> {
    await db.execute({ sql: 'DELETE FROM sign_in_failures WHERE rowid = ?', args: [id] });
  }
}
