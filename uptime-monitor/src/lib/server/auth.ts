import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import { ADMIN_PASSWORD } from '$app/env/private';

const COOKIE = 'uptime_admin';
const THIRTY_DAYS = 30 * 24 * 60 * 60;

/** Derived from the password, so changing ADMIN_PASSWORD signs every browser out. */
function sessionToken(password: string): string {
  return createHmac('sha256', password).update('uptime-monitor session v1').digest('base64url');
}

function sameText(a: string, b: string): boolean {
  // Hash both sides so the comparison takes the same time whatever their lengths.
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

export function passwordConfigured(): boolean {
  return Boolean(ADMIN_PASSWORD);
}

export function isSignedIn(cookies: Cookies): boolean {
  const cookie = cookies.get(COOKIE);
  return Boolean(ADMIN_PASSWORD && cookie && sameText(cookie, sessionToken(ADMIN_PASSWORD)));
}

export function signIn(cookies: Cookies, attempt: string): boolean {
  if (!ADMIN_PASSWORD || !sameText(attempt, ADMIN_PASSWORD)) return false;
  cookies.set(COOKIE, sessionToken(ADMIN_PASSWORD), {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: THIRTY_DAYS,
  });
  return true;
}

export function signOut(cookies: Cookies): void {
  cookies.delete(COOKIE, { path: '/' });
}
