import { ApiError } from '@gigadrive/sdk';
import { error, redirect } from '@sveltejs/kit';
import { formatDate } from '#lib/format.ts';
import { getShare, recordDownload, SHARE_ID_PATTERN } from '#lib/server/shares.ts';
import { BUCKET, inEnvironment, storage } from '#lib/server/storage.ts';
import type { RequestHandler } from './$types';

/**
 * The share link. It stays the same for the life of the share, while the signed URL it redirects
 * to is minted on every click and lasts one minute, the shortest File Storage allows. Forwarding
 * the signed URL therefore gives nobody lasting access; only this link does, until it expires.
 */
export const GET: RequestHandler = async ({ params, setHeaders }) => {
  setHeaders({ 'cache-control': 'no-store' });

  const share = SHARE_ID_PATTERN.test(params.id) ? await getShare(params.id) : null;
  if (!share || share.status !== 'ready' || !share.objectId || share.expiresAt === null) {
    error(404, 'There is no file at this link.');
  }
  if (share.trashedAt !== null) {
    error(410, 'The person who shared this file has removed it.');
  }
  if (share.expiresAt <= Date.now()) {
    error(410, `This link expired on ${formatDate(share.expiresAt)}.`);
  }

  let url: string;
  try {
    const access = await storage().storage.objects.getAccessUrl(BUCKET, share.objectId, {
      expiresInSeconds: 60,
      ...inEnvironment(),
    });
    url = access.url;
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 404) {
      error(410, 'This file is no longer stored.');
    }
    console.error('Could not mint an access URL', cause);
    error(502, 'The file could not be fetched. Try again in a moment.');
  }

  await recordDownload(share.id);
  // The URL is on the bucket's own delivery hostname, which SvelteKit only redirects to when told.
  redirect(302, url, { external: true });
};
