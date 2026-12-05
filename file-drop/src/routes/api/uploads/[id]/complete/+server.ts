import { ApiError } from '@gigadrive/sdk';
import { json } from '@sveltejs/kit';
import { getShare, markReady, SHARE_ID_PATTERN } from '#lib/server/shares.ts';
import { BUCKET, inEnvironment, storage } from '#lib/server/storage.ts';
import type { RequestHandler } from './$types';

/**
 * Called by the browser once its upload finished. The browser saying so is not proof, so this
 * reads the upload session back and only then marks the share as ready.
 */
export const POST: RequestHandler = async ({ params, url }) => {
  const share = SHARE_ID_PATTERN.test(params.id) ? await getShare(params.id) : null;
  if (!share || !share.uploadSessionId) return json({ error: 'No such upload.' }, { status: 404 });

  if (share.status === 'pending') {
    try {
      const files = storage().storage;
      const session = await files.uploadSessions.get(BUCKET, share.uploadSessionId, inEnvironment());
      if (session.state !== 'completed') {
        return json({ error: `The upload is ${session.state}, not completed.` }, { status: 409 });
      }
      const object = await files.objects.getByKey(BUCKET, share.objectKey, inEnvironment());
      if (!object) return json({ error: 'The file is not in the bucket.' }, { status: 409 });
      await markReady(share.id, object.id);
    } catch (error) {
      console.error('Could not confirm the upload', error);
      const message = error instanceof ApiError ? error.message : 'Could not confirm the upload.';
      return json({ error: message }, { status: 502 });
    }
  }

  const ready = await getShare(share.id);
  return json({ link: `${url.origin}/d/${share.id}`, expiresAt: ready?.expiresAt ?? null });
};
