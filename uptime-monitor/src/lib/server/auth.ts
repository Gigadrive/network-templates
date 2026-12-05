import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import { ADMIN_PASSWORD } from '$app/env/private';

/**
 * Over HTTPS the `__Host-` prefix makes the browser insist on Secure, Path=/ and no Domain, so no
 * other app on the same parent domain can set or overwrite the cookie. Plain http is only local.
 */
const cookieName = (url: URL) => (url.protocol === 'https:' ? '__Host-uptime_admin' : 'uptime_admin');
const SESSION_SECONDS = 30 * 24 * 60 * 60;

// A session is "<issued at>.<signature>", signed with the password. Nothing is stored on the
// server: changing ADMIN_PASSWORD invalidates every signature and signs everyone out, and the
// issued-at time limits a session to 30 days even if its cookie is kept longer.

function signature(password: string, issuedAt: number): string {
  return createHmac('sha256', password).update(`uptime-monitor session v2:${issuedAt}`).digest('base64url');
}

function sameText(a: string, b: string): boolean {
  // Hash both sides so the comparison takes the same time whatever their lengths.
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

export function passwordConfigured(): boolean {
  return Boolean(ADMIN_PASSWORD);
}

export function isSignedIn(cookies: Cookies, url: URL): boolean {
  const cookie = cookies.get(cookieName(url));
  if (!ADMIN_PASSWORD || !cookie) return false;
  const [issued, signed] = cookie.split('.');
  const issuedAt = Number(issued);
  const age = Date.now() / 1000 - issuedAt;
  if (!Number.isInteger(issuedAt) || !signed || age < -60 || age > SESSION_SECONDS) return false;
  return sameText(signed, signature(ADMIN_PASSWORD, issuedAt));
}

export function signIn(cookies: Cookies, url: URL, attempt: string): boolean {
  if (!ADMIN_PASSWORD || !sameText(attempt, ADMIN_PASSWORD)) return false;
  const issuedAt = Math.floor(Date.now() / 1000);
  cookies.set(cookieName(url), `${issuedAt}.${signature(ADMIN_PASSWORD, issuedAt)}`, {
    path: '/',
    httpOnly: true,
    secure: url.protocol === 'https:',
    sameSite: 'lax',
    maxAge: SESSION_SECONDS,
  });
  return true;
}

export function signOut(cookies: Cookies, url: URL): void {
  cookies.delete(cookieName(url), { path: '/', secure: url.protocol === 'https:' });
}
