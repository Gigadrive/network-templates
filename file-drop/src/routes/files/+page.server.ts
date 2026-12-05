import { ApiError } from '@gigadrive/sdk';
import { fail } from '@sveltejs/kit';
import {
  deleteShare,
  expireNow,
  getShare,
  listAbandonedUploads,
  listShares,
  setTrashed,
  type Share,
} from '#lib/server/shares.ts';
import { BUCKET, inEnvironment, storage } from '#lib/server/storage.ts';
import type { Actions, PageServerLoad } from './$types';

/**
 * Removes uploads that never finished. If the bytes landed anyway, the object goes to the trash
 * first, so no file is left in the bucket without a row pointing at it.
 */
async function cleanUpAbandonedUploads(): Promise<void> {
  for (const share of await listAbandonedUploads(20)) {
    try {
      const object = await storage().storage.objects.getByKey(BUCKET, share.objectKey, inEnvironment());
      if (object) await storage().storage.objects.delete(BUCKET, object.id, inEnvironment());
      await deleteShare(share.id);
    } catch (error) {
      // Leave the row for the next visit rather than losing track of the object.
      console.error(`Could not clean up abandoned upload ${share.id}`, error);
    }
  }
}

export const load: PageServerLoad = async ({ url }) => {
  await cleanUpAbandonedUploads();
  const shares = await listShares();
  return {
    now: Date.now(),
    origin: url.origin,
    live: shares.filter((share) => share.trashedAt === null),
    trashed: shares.filter((share) => share.trashedAt !== null),
  };
};

/** Reads the share named by the form's `id` field, or explains why it cannot. */
async function shareFromForm(
  request: Request
): Promise<(Share & { objectId: string }) | { message: string; status: 400 | 404 }> {
  const id = (await request.formData()).get('id');
  if (typeof id !== 'string') return { message: 'No file was chosen.', status: 400 };
  const share = await getShare(id);
  if (!share?.objectId) return { message: 'That file no longer exists.', status: 404 };
  return { ...share, objectId: share.objectId };
}

export const actions: Actions = {
  /** Ends the link now. The file stays in the bucket until you trash it. */
  expire: async ({ request }) => {
    const share = await shareFromForm(request);
    if ('message' in share) return fail(share.status, { message: share.message, error: true });
    await expireNow(share.id);
    return { message: `The link for ${share.fileName} no longer works.` };
  },

  /** Moves the object to the bucket's trash. File Storage keeps it there for 30 days. */
  trash: async ({ request }) => {
    const share = await shareFromForm(request);
    if ('message' in share) return fail(share.status, { message: share.message, error: true });
    try {
      await storage().storage.objects.delete(BUCKET, share.objectId, inEnvironment());
    } catch (error) {
      // A 404 means the object is not live any more, for example trashed from the console.
      if (!(error instanceof ApiError && error.status === 404)) {
        console.error('Could not trash the object', error);
        return fail(502, { message: `Could not move ${share.fileName} to the trash.`, error: true });
      }
    }
    await setTrashed(share.id, true);
    return { message: `${share.fileName} is in the trash. Its link stops working until you restore it.` };
  },

  /** Puts the object back at its key. The share's own expiry still applies. */
  restore: async ({ request }) => {
    const share = await shareFromForm(request);
    if ('message' in share) return fail(share.status, { message: share.message, error: true });
    try {
      await storage().storage.trash.restore(BUCKET, share.objectId, inEnvironment());
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        // Not in the trash. Either it is live again (restored from the console) or it was purged:
        // emptied from the trash, or past the 30 days File Storage keeps it.
        const live = await storage()
          .storage.objects.get(BUCKET, share.objectId, inEnvironment())
          .then(() => true)
          .catch(() => false);
        if (live) {
          await setTrashed(share.id, false);
          return { message: `${share.fileName} was already restored.` };
        }
        await deleteShare(share.id);
        return fail(404, { message: `${share.fileName} was deleted for good and cannot be restored.`, error: true });
      }
      console.error('Could not restore the object', error);
      return fail(502, { message: `Could not restore ${share.fileName}.`, error: true });
    }
    await setTrashed(share.id, false);
    return { message: `${share.fileName} is restored.` };
  },
};
