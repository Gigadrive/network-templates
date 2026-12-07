import 'server-only';

import { createHash, createHmac, scryptSync, timingSafeEqual } from 'node:crypto';

import { cookies } from 'next/headers';

import { cookieSettings } from './origin';

const MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

function adminPassword(): string | null {
  return process.env.ADMIN_PASSWORD || null;
}

export function isAdminConfigured(): boolean {
  return adminPassword() !== null;
}

/** Compares two strings in constant time, whatever their lengths. */
function sameText(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

let cachedKey: { password: string; key: Buffer } | undefined;

/**
 * The key that signs the session cookie. It is derived from the password with scrypt, so a stolen
 * cookie is no shortcut to guessing the password, and changing ADMIN_PASSWORD signs everyone out.
 */
function signingKey(password: string): Buffer {
  if (cachedKey?.password !== password) {
    cachedKey = { password, key: scryptSync(password, 'shop admin session v1', 32) };
  }
  return cachedKey.key;
}

function sign(issuedAt: string, password: string): string {
  return createHmac('sha256', signingKey(password)).update(issuedAt).digest('base64url');
}

/** Checks the password and starts a session. A wrong one is answered after a short delay. */
export async function signIn(attempt: string): Promise<boolean> {
  const password = adminPassword();
  if (!password || !sameText(attempt, password)) {
    await new Promise((resolve) => setTimeout(resolve, 700));
    return false;
  }
  const issuedAt = String(Date.now());
  const { name, options } = await cookieSettings('shop_admin');
  (await cookies()).set(name, `${issuedAt}.${sign(issuedAt, password)}`, { ...options, maxAge: MAX_AGE_SECONDS });
  return true;
}

export async function signOut(): Promise<void> {
  // A __Host- cookie is only replaced by one with the same attributes, so expire it that way.
  const { name, options } = await cookieSettings('shop_admin');
  (await cookies()).set(name, '', { ...options, maxAge: 0 });
}

/**
 * A session is `<issued at>.<signature>`. The server refuses it once it is seven days old, so a
 * copied cookie stops working even if the browser kept it.
 */
export async function isSignedIn(): Promise<boolean> {
  const password = adminPassword();
  const { name } = await cookieSettings('shop_admin');
  const value = (await cookies()).get(name)?.value;
  if (!password || !value) return false;
  const [issuedAt, signature] = value.split('.');
  if (!issuedAt || !signature || !sameText(signature, sign(issuedAt, password))) return false;
  const age = Date.now() - Number(issuedAt);
  return age >= -60_000 && age < MAX_AGE_SECONDS * 1000;
}
