import { json, redirect, text } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { isSignedIn } from '#lib/server/auth.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const handle: Handle = async ({ event, resolve }) => {
  const { request, url } = event;
  const isApi = url.pathname.startsWith('/api/');

  // Every app on *.gigadrive.app counts as the same site, so SameSite=Lax alone would let another
  // app there send requests with this app's cookie. A request that changes something must come
  // from this origin. SvelteKit checks Origin on form posts too; this also covers the JSON API.
  if (!SAFE_METHODS.has(request.method)) {
    const fetchSite = request.headers.get('sec-fetch-site');
    const origin = request.headers.get('origin');
    if ((fetchSite && fetchSite !== 'same-origin') || (origin && origin !== url.origin)) {
      const message = 'Cross-site requests are not allowed.';
      return isApi ? json({ error: message }, { status: 403 }) : text(message, { status: 403 });
    }
    // A cross-site page can send text/plain without a preflight, so the API takes JSON only.
    const contentType = request.headers.get('content-type') ?? '';
    if (isApi && contentType.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return json({ error: 'Send the request as application/json.' }, { status: 415 });
    }
  }

  // Uploading and the file list need the password. Share links under /d/ stay public.
  event.locals.signedIn = isSignedIn(event.cookies, url);
  if (!event.locals.signedIn) {
    if (isApi) {
      return json({ error: 'Sign in to upload files.' }, { status: 401 });
    }
    if (url.pathname === '/files' || url.pathname.startsWith('/files/')) {
      redirect(303, '/');
    }
  }

  return resolve(event);
};
