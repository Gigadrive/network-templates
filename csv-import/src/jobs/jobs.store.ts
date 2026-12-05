import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Row } from '@libsql/client';
import type { CleanResult, ColumnMapping, Progress } from '../csv/clean.js';
import { db } from '../db/client.js';

export type JobStatus = 'uploading' | 'queued' | 'processing' | 'saving' | 'done' | 'failed';

export interface Job {
  id: string;
  fileName: string;
  size: number;
  status: JobStatus;
  inputKey: string;
  uploadSessionId: string | null;
  /** When the upload session expires, in Unix milliseconds. */
  uploadExpiresAt: number | null;
  attempt: number;
  createdAt: number;
  queuedAt: number | null;
  startedAt: number | null;
  finishedAt: number | null;
  updatedAt: number;
  bytesRead: number;
  rowsRead: number;
  rowsValid: number;
  rowsInvalid: number;
  rowsDuplicate: number;
  delimiter: string | null;
  columns: ColumnMapping[];
  problems: Record<string, number>;
  error: string | null;
  cleanedKey: string | null;
  cleanedSize: number | null;
  errorsKey: string | null;
  errorsSize: number | null;
}

export const ACTIVE: readonly JobStatus[] = ['uploading', 'queued', 'processing', 'saving'];

/**
 * What the pages and the API show. A job still waiting for its upload after the upload session
 * expired never gets its file, since an expired session cannot be resumed: it shows as expired.
 */
export type JobState = JobStatus | 'expired';

export function jobState(job: Job, now = Date.now()): JobState {
  return job.status === 'uploading' && job.uploadExpiresAt !== null && now >= job.uploadExpiresAt ? 'expired' : job.status;
}

export const isActive = (job: Job) => ACTIVE.includes(job.status) && jobState(job) !== 'expired';
export const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const num = (value: unknown) => (value === null || value === undefined ? null : Number(value));
const str = (value: unknown) => (value === null || value === undefined ? null : String(value));

function toJob(row: Row): Job {
  return {
    id: String(row.id),
    fileName: String(row.file_name),
    size: Number(row.size),
    status: String(row.status) as JobStatus,
    inputKey: String(row.input_key),
    uploadSessionId: str(row.upload_session_id),
    uploadExpiresAt: num(row.upload_expires_at),
    attempt: Number(row.attempt),
    createdAt: Number(row.created_at),
    queuedAt: num(row.queued_at),
    startedAt: num(row.started_at),
    finishedAt: num(row.finished_at),
    updatedAt: Number(row.updated_at),
    bytesRead: Number(row.bytes_read),
    rowsRead: Number(row.rows_read),
    rowsValid: Number(row.rows_valid),
    rowsInvalid: Number(row.rows_invalid),
    rowsDuplicate: Number(row.rows_duplicate),
    delimiter: str(row.delimiter),
    columns: row.columns ? (JSON.parse(String(row.columns)) as ColumnMapping[]) : [],
    problems: row.problems ? (JSON.parse(String(row.problems)) as Record<string, number>) : {},
    error: str(row.error),
    cleanedKey: str(row.cleaned_key),
    cleanedSize: num(row.cleaned_size),
    errorsKey: str(row.errors_key),
    errorsSize: num(row.errors_size),
  };
}

/** The SQL for the `jobs` table. Each run of a job holds its attempt number, see `claim`. */
@Injectable()
export class JobsStore {
  newId(): string {
    return randomUUID();
  }

  async create(job: { id: string; fileName: string; size: number; inputKey: string }): Promise<void> {
    const now = Date.now();
    await db.execute({
      sql: `INSERT INTO jobs (id, file_name, size, status, input_key, created_at, updated_at)
            VALUES (?, ?, ?, 'uploading', ?, ?, ?)`,
      args: [job.id, job.fileName, job.size, job.inputKey, now, now],
    });
  }

  async setUploadSession(id: string, sessionId: string, expiresAt: number): Promise<void> {
    await db.execute({
      sql: 'UPDATE jobs SET upload_session_id = ?, upload_expires_at = ? WHERE id = ?',
      args: [sessionId, expiresAt, id],
    });
  }

  async get(id: string): Promise<Job | null> {
    const result = await db.execute({ sql: 'SELECT * FROM jobs WHERE id = ?', args: [id] });
    return result.rows[0] ? toJob(result.rows[0]) : null;
  }

  async list(limit = 100): Promise<Job[]> {
    const result = await db.execute({ sql: 'SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?', args: [limit] });
    return result.rows.map(toJob);
  }

  /** Moves an upload to the queue. False when it was not waiting for its upload. */
  async markQueued(id: string): Promise<boolean> {
    const now = Date.now();
    const result = await db.execute({
      sql: `UPDATE jobs SET status = 'queued', queued_at = ?, updated_at = ? WHERE id = ? AND status = 'uploading'`,
      args: [now, now, id],
    });
    return result.rowsAffected === 1;
  }

  /** Undoes markQueued when the message could not be sent, so the browser can try again. */
  async unqueue(id: string): Promise<void> {
    await db.execute({
      sql: `UPDATE jobs SET status = 'uploading', queued_at = NULL, updated_at = ? WHERE id = ? AND status = 'queued'`,
      args: [Date.now(), id],
    });
  }

  /**
   * Starts a run and returns its attempt number. A finished, deleted or never-uploaded job
   * returns null, so a repeated delivery does nothing. A job that failed can be claimed again,
   * which is how a retried delivery picks it back up.
   */
  async claim(id: string): Promise<{ job: Job; attempt: number } | null> {
    const now = Date.now();
    const result = await db.execute({
      sql: `UPDATE jobs SET status = 'processing', attempt = attempt + 1, started_at = ?, updated_at = ?,
              finished_at = NULL, error = NULL, bytes_read = 0, rows_read = 0, rows_valid = 0,
              rows_invalid = 0, rows_duplicate = 0, problems = NULL
            WHERE id = ? AND status IN ('queued', 'processing', 'saving', 'failed')
            RETURNING *`,
      args: [now, now, id],
    });
    const row = result.rows[0];
    return row ? { job: toJob(row), attempt: Number(row.attempt) } : null;
  }

  /**
   * Records progress for one run. False when the run no longer owns the job, because the job
   * was deleted or a later delivery claimed it: the caller then stops.
   */
  async progress(id: string, attempt: number, progress: Progress): Promise<boolean> {
    const result = await db.execute({
      sql: `UPDATE jobs SET bytes_read = ?, rows_read = ?, rows_valid = ?, rows_invalid = ?, rows_duplicate = ?,
              updated_at = ?
            WHERE id = ? AND attempt = ? AND status = 'processing'`,
      args: [
        progress.bytesRead,
        progress.rowsRead,
        progress.rowsValid,
        progress.rowsInvalid,
        progress.rowsDuplicate,
        Date.now(),
        id,
        attempt,
      ],
    });
    return result.rowsAffected === 1;
  }

  async saving(id: string, attempt: number, result: CleanResult): Promise<boolean> {
    const update = await db.execute({
      sql: `UPDATE jobs SET status = 'saving', bytes_read = ?, rows_read = ?, rows_valid = ?, rows_invalid = ?,
              rows_duplicate = ?, delimiter = ?, columns = ?, problems = ?, updated_at = ?
            WHERE id = ? AND attempt = ? AND status = 'processing'`,
      args: [
        result.bytesRead,
        result.rowsRead,
        result.rowsValid,
        result.rowsInvalid,
        result.rowsDuplicate,
        result.delimiter,
        JSON.stringify(result.columns),
        JSON.stringify(result.problems),
        Date.now(),
        id,
        attempt,
      ],
    });
    return update.rowsAffected === 1;
  }

  async complete(
    id: string,
    attempt: number,
    files: { cleanedKey: string; cleanedSize: number; errorsKey: string; errorsSize: number }
  ): Promise<void> {
    const now = Date.now();
    await db.execute({
      sql: `UPDATE jobs SET status = 'done', cleaned_key = ?, cleaned_size = ?, errors_key = ?, errors_size = ?,
              finished_at = ?, updated_at = ?
            WHERE id = ? AND attempt = ? AND status = 'saving'`,
      args: [files.cleanedKey, files.cleanedSize, files.errorsKey, files.errorsSize, now, now, id, attempt],
    });
  }

  async fail(id: string, attempt: number, message: string): Promise<void> {
    const now = Date.now();
    await db.execute({
      sql: `UPDATE jobs SET status = 'failed', error = ?, finished_at = ?, updated_at = ?
            WHERE id = ? AND attempt = ? AND status IN ('processing', 'saving')`,
      args: [message.slice(0, 1000), now, now, id, attempt],
    });
  }

  async delete(id: string): Promise<void> {
    await db.execute({ sql: 'DELETE FROM jobs WHERE id = ?', args: [id] });
  }
}
