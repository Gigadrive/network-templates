// Uploaded photos. A deployment keeps them in the private `pictures` bucket and hands players a
// signed URL that lasts an hour; on your machine, where File Storage has no stand-in, they are
// files in uploads/.

import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ApiError, GigadriveClient } from '@gigadrive/sdk';
import { BUCKET, config } from './config.js';

// Inside a Function the client authenticates as the deployment itself, with no key to set.
const gigadrive = config.onPlatform ? new GigadriveClient() : null;
const LOCAL_DIR = path.resolve('uploads');

/** A signed URL is minted for an hour and handed out while it has at least half of that left. */
const URL_LIFETIME_SECONDS = 60 * 60;
const MIN_REMAINING_MS = 30 * 60 * 1000;
const MAX_CACHED = 500;
const urls = new Map<string, { url: string; expiresAt: number }>();

export type PhotoType = 'image/jpeg' | 'image/png' | 'image/webp';

/** The type the bytes really are, read from their first bytes rather than from the request. */
export function sniffImage(bytes: Buffer): PhotoType | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.length > 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const EXTENSIONS: Record<PhotoType, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Stores a room's photo and returns its key. */
export async function savePhoto(code: string, bytes: Buffer, type: PhotoType): Promise<string> {
  const key = `rooms/${code}.${EXTENSIONS[type]}`;
  if (gigadrive) {
    await gigadrive.storage.upload({ bucket: BUCKET, key, data: bytes, contentType: type, waitForCompletion: true });
  } else {
    await mkdir(path.join(LOCAL_DIR, 'rooms'), { recursive: true });
    await writeFile(path.join(LOCAL_DIR, key), bytes);
  }
  return key;
}

/**
 * Where the browser loads a photo from: a signed URL on the bucket's delivery hostname, or
 * null when the photo is gone. Locally the caller serves the file itself (see localPhoto).
 */
export async function photoUrl(key: string): Promise<string | null> {
  if (!gigadrive) return null;
  const cached = urls.get(key);
  if (cached && cached.expiresAt - Date.now() > MIN_REMAINING_MS) return cached.url;

  const object = await gigadrive.storage.objects.getByKey(BUCKET, key);
  if (!object) return null;
  const access = await gigadrive.storage.objects.getAccessUrl(BUCKET, object.id, { expiresInSeconds: URL_LIFETIME_SECONDS });
  urls.delete(key);
  urls.set(key, { url: access.url, expiresAt: access.expiresAt ? Date.parse(access.expiresAt) : Date.now() + URL_LIFETIME_SECONDS * 1000 });
  for (const [cachedKey, entry] of urls) {
    if (urls.size <= MAX_CACHED && entry.expiresAt - Date.now() > MIN_REMAINING_MS) break;
    urls.delete(cachedKey);
  }
  return access.url;
}

export async function localPhoto(key: string): Promise<Buffer | null> {
  return readFile(path.join(LOCAL_DIR, key)).catch(() => null);
}

export async function deletePhoto(key: string): Promise<void> {
  urls.delete(key);
  if (!gigadrive) {
    await unlink(path.join(LOCAL_DIR, key)).catch(() => {});
    return;
  }
  try {
    const object = await gigadrive.storage.objects.getByKey(BUCKET, key);
    if (object) await gigadrive.storage.objects.delete(BUCKET, object.id);
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
  }
}
