import { createHash, createHmac, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import { UPLOAD_PASSWORD } from '$app/env/private';

const MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/**
 * Over HTTPS the cookie carries the `__Host-` prefix, so the browser only accepts it when it is
 * Secure, has Path=/ and names no Domain: no other app on the same parent domain can set or
 * shadow it. Plain http://localhost cannot use the prefix.
 */
function cookie(url: URL) {
  const secure = url.protocol === 'https:';
  return {
    name: secure ? '__Host-file_drop_session' : 'file_drop_session',
    options: { path: '/', httpOnly: true, sameSite: 'lax', secure, maxAge: MAX_AGE_SECONDS } as const,
  };
}

let cachedKey: { password: string; key: Buffer } | undefined;

/**
 * The key that signs session cookies. scrypt makes it slow to derive, so a stolen cookie is no
 * shortcut to guessing the password. It depends only on the password, which keeps sessions
 * stateless and means changing UPLOAD_PASSWORD signs every browser out.
 */
function signingKey(password: string): Buffer {
  if (cachedKey?.password !== password) {
    cachedKey = { password, key: scryptSync(password, 'file-drop session key v1', 32) };
  }
  return cachedKey.key;
}

function sign(issuedAt: string, password: string): string {
  return createHmac('sha256', signingKey(password)).update(issuedAt).digest('base64url');
}

/** Compares two strings in constant time, whatever their lengths. */
function sameText(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

export function passwordConfigured(): boolean {
  return Boolean(UPLOAD_PASSWORD);
}

/** A session is `<issued at>.<signature>`, and the server refuses it once it is 30 days old. */
export function isSignedIn(cookies: Cookies, url: URL): boolean {
  const value = cookies.get(cookie(url).name);
  if (!UPLOAD_PASSWORD || !value) return false;
  const [issuedAt, signature] = value.split('.');
  if (!issuedAt || !signature || !sameText(signature, sign(issuedAt, UPLOAD_PASSWORD))) return false;
  const age = Date.now() - Number(issuedAt);
  return age >= -60_000 && age < MAX_AGE_SECONDS * 1000;
}

export async function signIn(cookies: Cookies, url: URL, attempt: string): Promise<boolean> {
  if (!UPLOAD_PASSWORD || !sameText(attempt, UPLOAD_PASSWORD)) {
    // Slows down guessing from one client.
    await new Promise((resolve) => setTimeout(resolve, 500));
    return false;
  }
  const issuedAt = String(Date.now());
  const { name, options } = cookie(url);
  cookies.set(name, `${issuedAt}.${sign(issuedAt, UPLOAD_PASSWORD)}`, options);
  return true;
}

export function signOut(cookies: Cookies, url: URL): void {
  // Expired with the same attributes it was set with, or a __Host- cookie would not be replaced.
  const { name, options } = cookie(url);
  cookies.delete(name, { path: options.path, httpOnly: options.httpOnly, sameSite: options.sameSite, secure: options.secure });
}
