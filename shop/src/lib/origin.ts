import 'server-only';

import { headers } from 'next/headers';

/** The origin the browser used, such as https://shop-abc123.gigadrive.app. */
export async function requestOrigin(): Promise<URL> {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost';
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const proto = h.get('x-forwarded-proto') ?? (local ? 'http' : 'https');
  return new URL(`${proto}://${host}`);
}

/**
 * Every app on *.gigadrive.app shares that parent domain. Over HTTPS a cookie named with the
 * __Host- prefix is one the browser refuses to let another app set or shadow. Plain
 * http://localhost cannot use the prefix.
 */
export async function cookieSettings(name: string) {
  const secure = (await requestOrigin()).protocol === 'https:';
  return {
    name: secure ? `__Host-${name}` : name,
    options: { httpOnly: true, secure, sameSite: 'lax', path: '/' } as const,
  };
}
