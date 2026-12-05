/**
 * Refuses cross-site writes. Every app on a shared parent domain such as gigadrive.app counts as
 * the same site to a browser, so SameSite cookies alone do not stop another app there from
 * posting to this one with the user's cookie.
 */
export default defineEventHandler((event) => {
  const method = event.method;
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;

  // Browsers send Sec-Fetch-Site on every request. Where it is missing (older browsers, curl),
  // fall back to comparing the Origin header, when there is one, with this host.
  const fetchSite = getRequestHeader(event, 'sec-fetch-site');
  if (fetchSite !== undefined && fetchSite !== 'same-origin') {
    throw createError({ statusCode: 403, statusMessage: 'Cross-site requests are not allowed.' });
  }
  const origin = getRequestHeader(event, 'origin');
  if (fetchSite === undefined && origin !== undefined) {
    let originHost: string | undefined;
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = undefined;
    }
    if (originHost !== getRequestHost(event, { xForwardedHost: true })) {
      throw createError({ statusCode: 403, statusMessage: 'Cross-site requests are not allowed.' });
    }
  }

  // HTML forms can only send form or text bodies, so requiring JSON shuts out the other way a
  // page elsewhere could make a browser post here without CORS.
  if (method === 'POST') {
    const type = getRequestHeader(event, 'content-type') ?? '';
    if (!type.toLowerCase().startsWith('application/json')) {
      throw createError({ statusCode: 415, statusMessage: 'Send the request body as application/json.' });
    }
  }
});
