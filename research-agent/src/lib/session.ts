import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { cookies, headers } from 'next/headers';

import { config } from './config';

/**
 * A sign-in is a cookie holding a random id and the time it was issued, signed with a key derived
 * from RESEARCH_PASSWORD. Changing the password therefore signs everyone out, and the server
 * refuses a session older than `config.sessionDays`, whatever the browser kept.
 */
const SESSION_MS = config.sessionDays * 86_400_000;
const SECURE = process.env.NODE_ENV === 'production';
// Every app on *.gigadrive.app shares that parent domain. The __Host- prefix makes the browser
// refuse a cookie of this name that another app sets for the whole domain. It needs HTTPS, so
// local development keeps the plain name.
const COOKIE_NAME = SECURE ? '__Host-research_session' : 'research_session';
const COOKIE_OPTIONS = { httpOnly: true, secure: SECURE, sameSite: 'lax', path: '/' } as const;

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

/** Compares two strings in constant time, whatever their lengths. */
function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b));
}

function sign(value: string): string {
  return createHmac('sha256', `research-agent/session:${config.password}`).update(value).digest('base64url');
}

export function isSignInConfigured(): boolean {
  return config.password !== '';
}

export function passwordMatches(candidate: string): boolean {
  return isSignInConfigured() && safeEqual(candidate, config.password);
}

export async function startSession(): Promise<void> {
  const value = `${randomUUID()}.${Date.now()}`;
  (await cookies()).set(COOKIE_NAME, `${value}.${sign(value)}`, { ...COOKIE_OPTIONS, maxAge: SESSION_MS / 1000 });
}

export async function endSession(): Promise<void> {
  // A __Host- cookie is only replaced by one with the same attributes, so expire it that way.
  (await cookies()).set(COOKIE_NAME, '', { ...COOKIE_OPTIONS, maxAge: 0 });
}

export async function isSignedIn(): Promise<boolean> {
  const raw = (await cookies()).get(COOKIE_NAME)?.value;
  if (!raw || !isSignInConfigured()) return false;
  const [id, issued, signature] = raw.split('.');
  if (!id || !issued || !signature || !safeEqual(signature, sign(`${id}.${issued}`))) return false;
  const age = Date.now() - Number(issued);
  return Number.isFinite(age) && age >= 0 && age <= SESSION_MS;
}

/**
 * Every app on *.gigadrive.app counts as the same site, so SameSite=Lax alone would let another
 * app there post to this one with the visitor's cookie. Requests that change something must come
 * from this origin. Next.js checks the Origin of server actions too; this also covers
 * Sec-Fetch-Site and keeps the rule in one visible place.
 */
export async function isSameOrigin(): Promise<boolean> {
  const list = await headers();
  const fetchSite = list.get('sec-fetch-site');
  if (fetchSite !== null && fetchSite !== 'same-origin') return false;
  const origin = list.get('origin');
  if (origin === null) return true;
  try {
    return new URL(origin).host === (list.get('x-forwarded-host') ?? list.get('host'));
  } catch {
    return false;
  }
}
