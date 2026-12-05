import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { cookies } from 'next/headers';

const SECURE = process.env.NODE_ENV === 'production';
// Every app on *.gigadrive.app shares that parent domain. The __Host- prefix makes the browser refuse
// a cookie of this name that another app sets for the whole domain. It needs HTTPS, so local
// development keeps the plain name.
const COOKIE_NAME = SECURE ? '__Host-admin_session' : 'admin_session';
const MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const COOKIE_OPTIONS = { httpOnly: true, secure: SECURE, sameSite: 'lax', path: '/' } as const;

function adminPassword(): string | null {
  const value = process.env.ADMIN_PASSWORD;
  return value ? value : null;
}

export function isAdminConfigured(): boolean {
  return adminPassword() !== null;
}

/** Compares two strings in constant time, whatever their lengths. */
export function safeEqual(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

// The signing key is derived from the password, so changing ADMIN_PASSWORD signs everyone out.
function sign(payload: string, password: string): string {
  return createHmac('sha256', `admin-session:${password}`).update(payload).digest('base64url');
}

export function checkPassword(input: string): boolean {
  const password = adminPassword();
  return password !== null && safeEqual(input, password);
}

export async function startSession(): Promise<void> {
  const password = adminPassword();
  if (!password) throw new Error('ADMIN_PASSWORD is not set.');
  const expires = String(Date.now() + MAX_AGE_SECONDS * 1000);
  (await cookies()).set(COOKIE_NAME, `${expires}.${sign(expires, password)}`, {
    ...COOKIE_OPTIONS,
    maxAge: MAX_AGE_SECONDS,
  });
}

export async function endSession(): Promise<void> {
  // A __Host- cookie is only replaced by one with the same attributes, so expire it that way.
  (await cookies()).set(COOKIE_NAME, '', { ...COOKIE_OPTIONS, maxAge: 0 });
}

export async function isSignedIn(): Promise<boolean> {
  const password = adminPassword();
  const value = (await cookies()).get(COOKIE_NAME)?.value;
  if (!password || !value) return false;
  const [expires, signature] = value.split('.');
  if (!expires || !signature) return false;
  return safeEqual(signature, sign(expires, password)) && Number(expires) > Date.now();
}
