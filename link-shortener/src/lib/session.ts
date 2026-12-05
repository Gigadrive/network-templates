import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { cookies } from 'next/headers';

const COOKIE_NAME = 'admin_session';
const MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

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
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: MAX_AGE_SECONDS,
  });
}

export async function endSession(): Promise<void> {
  (await cookies()).delete(COOKIE_NAME);
}

export async function isSignedIn(): Promise<boolean> {
  const password = adminPassword();
  const value = (await cookies()).get(COOKIE_NAME)?.value;
  if (!password || !value) return false;
  const [expires, signature] = value.split('.');
  if (!expires || !signature) return false;
  return safeEqual(signature, sign(expires, password)) && Number(expires) > Date.now();
}
