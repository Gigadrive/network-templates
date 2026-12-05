import type { Handle } from '@sveltejs/kit/hooks';

// Every app on *.gigadrive.app shares a parent domain, so another app there counts as the same
// site and SameSite=Lax alone would let it send the admin cookie. Browsers label each request with
// Sec-Fetch-Site; anything that changes state must come from this app's own pages. SvelteKit's own
// origin check covers form posts as well. Queue deliveries come from the platform, not a browser,
// and carry no Sec-Fetch-Site header.
export const handle: Handle = async ({ event, resolve }) => {
  const site = event.request.headers.get('sec-fetch-site');
  const changesState = event.request.method !== 'GET' && event.request.method !== 'HEAD';
  if (changesState && site && site !== 'same-origin') {
    return new Response('Cross-site requests are refused.', { status: 403 });
  }
  return resolve(event);
};
