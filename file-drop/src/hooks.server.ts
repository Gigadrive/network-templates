import { json, redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { isSignedIn } from '#lib/server/auth.ts';

// Uploading and the file list need the password. Share links under /d/ stay public.
export const handle: Handle = async ({ event, resolve }) => {
  event.locals.signedIn = isSignedIn(event.cookies);

  if (!event.locals.signedIn) {
    const path = event.url.pathname;
    if (path.startsWith('/api/')) {
      return json({ error: 'Sign in to upload files.' }, { status: 401 });
    }
    if (path === '/files' || path.startsWith('/files/')) {
      redirect(303, '/');
    }
  }

  return resolve(event);
};
