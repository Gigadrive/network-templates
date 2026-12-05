import { ApiError } from '@gigadrive/sdk';
import { json } from '@sveltejs/kit';
import { MAX_UPLOAD_MB } from '$app/env/private';
import { isAllowedExpiry } from '#lib/expiry.ts';
import { formatBytes } from '#lib/format.ts';
import { createPendingShare, deleteShare, newShareId, setUploadSession } from '#lib/server/shares.ts';
import { BUCKET, inEnvironment, storage } from '#lib/server/storage.ts';
import type { RequestHandler } from './$types';

const CONTENT_TYPE_PATTERN = /^[\w.+-]+\/[\w.+-]+$/;

/**
 * Opens an upload session for one file. The browser sends the bytes straight to the URL this
 * returns, so they never pass through this Function. The session is good for exactly this key,
 * this size and this SHA-256.
 */
export const POST: RequestHandler = async ({ request }) => {
  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== 'object' || body === null) {
    return json({ error: 'Send the file details as JSON.' }, { status: 400 });
  }
  const { name, size, sha256, contentType, expiresInSeconds } = body as Record<string, unknown>;

  const fileName = typeof name === 'string' ? name.trim() : '';
  if (!fileName || fileName.length > 255) {
    return json({ error: 'The file needs a name of at most 255 characters.' }, { status: 400 });
  }
  const maxBytes = Math.floor(MAX_UPLOAD_MB * 1024 * 1024);
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1) {
    return json({ error: 'The file is empty.' }, { status: 400 });
  }
  if (size > maxBytes) {
    return json({ error: `Files can be at most ${formatBytes(maxBytes)}.` }, { status: 413 });
  }
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    return json({ error: 'The checksum is not a SHA-256 hex digest.' }, { status: 400 });
  }
  if (!isAllowedExpiry(expiresInSeconds)) {
    return json({ error: 'Choose 1 hour, 1 day, 7 days or 30 days.' }, { status: 400 });
  }
  const type =
    typeof contentType === 'string' && contentType.length <= 255 && CONTENT_TYPE_PATTERN.test(contentType)
      ? contentType
      : 'application/octet-stream';

  // The server picks the key. Each share gets its own prefix, so two files with the same name
  // never overwrite each other, and the last segment keeps the name for the download.
  const id = newShareId();
  // File Storage refuses control, zero-width and text-direction characters in a key, and "." or
  // ".." as a path segment. Those characters become hyphens, and a name of only dots becomes "file".
  const cleaned = fileName.replace(/[\\/\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '-');
  const safeName = /^\.+$/.test(cleaned) ? 'file' : cleaned;
  const objectKey = `shares/${id}/${safeName}`;

  await createPendingShare({ id, fileName, objectKey, contentType: type, size, lifetimeSeconds: expiresInSeconds });

  try {
    const { session, upload } = await storage().storage.uploadSessions.create(
      BUCKET,
      { key: objectKey, contentLength: size, checksumSha256: sha256, contentType: type },
      inEnvironment()
    );
    if (!upload) throw new Error('The storage API returned no upload URL.');
    await setUploadSession(id, session.id);
    return json({ id, uploadUrl: upload.url, expiresAt: session.expiresAt });
  } catch (error) {
    await deleteShare(id);
    // A 400 or 422 from File Storage is about the file's details, so it is the caller's to fix.
    if (error instanceof ApiError && (error.status === 400 || error.status === 422)) {
      return json({ error: `File Storage refused the file: ${error.message}` }, { status: 400 });
    }
    console.error('Could not open an upload session', error);
    const message =
      error instanceof ApiError ? `File Storage refused the upload: ${error.message}` : 'Could not start the upload.';
    return json({ error: message }, { status: 502 });
  }
};
