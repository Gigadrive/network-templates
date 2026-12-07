import 'server-only';

import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { GigadriveClient } from '@gigadrive/sdk';

/** The public bucket declared under services.storage in gigadrive.yaml. */
const BUCKET = 'photos';

/** Where development keeps photos when no Gigadrive credential is set. */
export const LOCAL_PHOTO_DIR = path.join(process.cwd(), '.local-photos');

/**
 * A deployed Function always has GIGADRIVE_CLIENT_ID, its own credential, injected. Without it, as
 * on a fresh local checkout, photos go to a folder next to the app instead.
 */
function useBucket(): boolean {
  return Boolean(process.env.GIGADRIVE_CLIENT_ID);
}

let client: GigadriveClient | undefined;

function storage(): GigadriveClient {
  // Inside a Function the client reads the injected credential and application ID, and the
  // credential knows its environment. On your machine they come from .env.local.
  client ??= new GigadriveClient();
  return client;
}

/** A deployed Function leaves the environment out; an API key on your machine has to name it. */
function inEnvironment(): { environment?: string } {
  const environment = process.env.STORAGE_ENVIRONMENT;
  return environment ? { environment } : {};
}

export type StoredPhoto = { key: string; url: string; objectId: string | null };

/** Stores a photo's bytes under `key` and returns the URL the storefront shows it from. */
export async function putPhoto(key: string, bytes: Uint8Array, contentType: string): Promise<StoredPhoto> {
  if (!useBucket()) {
    const file = path.join(LOCAL_PHOTO_DIR, key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
    return { key, url: `/local-photos/${key}`, objectId: null };
  }
  const { url, object } = await storage().storage.upload({
    bucket: BUCKET,
    key,
    data: bytes,
    contentType,
    ...inEnvironment(),
    waitForCompletion: true,
  });
  return { key, url, objectId: object?.id ?? null };
}

/** Deletes a photo. File Storage keeps it in the bucket's trash for 30 days. */
export async function deletePhoto(photo: { key: string; objectId: string | null }): Promise<void> {
  if (!useBucket()) {
    await rm(path.join(LOCAL_PHOTO_DIR, photo.key), { force: true });
    return;
  }
  const objectId = photo.objectId ?? (await storage().storage.objects.getByKey(BUCKET, photo.key, inEnvironment()))?.id;
  if (objectId) await storage().storage.objects.delete(BUCKET, objectId, inEnvironment());
}
