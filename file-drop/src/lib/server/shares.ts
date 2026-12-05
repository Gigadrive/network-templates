import { randomInt } from 'node:crypto';
import type { Row } from '@libsql/client';
import { db } from './db.ts';

/** One shared file: a row in the `shares` table, pointing at one object in the bucket. */
export interface Share {
  id: string;
  fileName: string;
  objectKey: string;
  objectId: string | null;
  uploadSessionId: string | null;
  contentType: string;
  size: number;
  lifetimeSeconds: number;
  status: 'pending' | 'ready';
  createdAt: number;
  expiresAt: number | null;
  trashedAt: number | null;
  downloadCount: number;
  lastDownloadedAt: number | null;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/** 14 characters from a 57-letter alphabet: about 80 bits, so links cannot be guessed. */
export function newShareId(): string {
  return Array.from({ length: 14 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
}

export const SHARE_ID_PATTERN = /^[A-Za-z0-9]{14}$/;

const nullableNumber = (value: Row[string]) => (value === null ? null : Number(value));

function toShare(row: Row): Share {
  return {
    id: String(row.id),
    fileName: String(row.file_name),
    objectKey: String(row.object_key),
    objectId: row.object_id === null ? null : String(row.object_id),
    uploadSessionId: row.upload_session_id === null ? null : String(row.upload_session_id),
    contentType: String(row.content_type),
    size: Number(row.size),
    lifetimeSeconds: Number(row.lifetime_seconds),
    status: row.status === 'ready' ? 'ready' : 'pending',
    createdAt: Number(row.created_at),
    expiresAt: nullableNumber(row.expires_at),
    trashedAt: nullableNumber(row.trashed_at),
    downloadCount: Number(row.download_count),
    lastDownloadedAt: nullableNumber(row.last_downloaded_at),
  };
}

export async function getShare(id: string): Promise<Share | null> {
  const { rows } = await db().execute({ sql: 'SELECT * FROM shares WHERE id = ?', args: [id] });
  return rows[0] ? toShare(rows[0]) : null;
}

/** Every finished upload, newest first. Uploads that were started and never finished are left out. */
export async function listShares(): Promise<Share[]> {
  const { rows } = await db().execute(
    "SELECT * FROM shares WHERE status = 'ready' ORDER BY created_at DESC LIMIT 500"
  );
  return rows.map(toShare);
}

export async function createPendingShare(input: {
  id: string;
  fileName: string;
  objectKey: string;
  contentType: string;
  size: number;
  lifetimeSeconds: number;
}): Promise<void> {
  await db().execute({
    sql: `INSERT INTO shares (id, file_name, object_key, content_type, size, lifetime_seconds, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [input.id, input.fileName, input.objectKey, input.contentType, input.size, input.lifetimeSeconds, Date.now()],
  });
}

export async function setUploadSession(id: string, uploadSessionId: string): Promise<void> {
  await db().execute({ sql: 'UPDATE shares SET upload_session_id = ? WHERE id = ?', args: [uploadSessionId, id] });
}

/** The link's clock starts when the file has landed, not when the upload began. */
export async function markReady(id: string, objectId: string): Promise<void> {
  await db().execute({
    sql: `UPDATE shares SET status = 'ready', object_id = ?, expires_at = ? + lifetime_seconds * 1000
          WHERE id = ? AND status = 'pending'`,
    args: [objectId, Date.now(), id],
  });
}

export async function deleteShare(id: string): Promise<void> {
  await db().execute({ sql: 'DELETE FROM shares WHERE id = ?', args: [id] });
}

/**
 * Uploads started more than a day ago that never reached `ready`, oldest first. Their upload
 * sessions expired long ago, though the bytes may have landed before the browser went away.
 */
export async function listAbandonedUploads(limit: number): Promise<Share[]> {
  const { rows } = await db().execute({
    sql: "SELECT * FROM shares WHERE status = 'pending' AND created_at < ? ORDER BY created_at LIMIT ?",
    args: [Date.now() - 24 * 60 * 60 * 1000, limit],
  });
  return rows.map(toShare);
}

export async function recordDownload(id: string): Promise<void> {
  await db().execute({
    sql: 'UPDATE shares SET download_count = download_count + 1, last_downloaded_at = ? WHERE id = ?',
    args: [Date.now(), id],
  });
}

export async function expireNow(id: string): Promise<void> {
  await db().execute({
    sql: 'UPDATE shares SET expires_at = ? WHERE id = ? AND expires_at > ?',
    args: [Date.now(), id, Date.now()],
  });
}

export async function setTrashed(id: string, trashed: boolean): Promise<void> {
  await db().execute({
    sql: 'UPDATE shares SET trashed_at = ? WHERE id = ?',
    args: [trashed ? Date.now() : null, id],
  });
}
