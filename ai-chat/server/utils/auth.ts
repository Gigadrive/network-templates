import { createHash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

import { and, eq, gt, lt } from 'drizzle-orm';
import type { H3Event } from 'h3';

import { db, schema } from '../db';

const scryptAsync = (password: string, salt: Buffer, keylen: number, options: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, keylen, options, (error, key) => (error ? reject(error) : resolve(key)))
  );

// scrypt with N=2^15, r=8, p=3: one of OWASP's equivalent recommended settings. It needs 32 MB
// per hash, where N=2^17 would need 128 MB and could exhaust a 256 MB Function under a few
// parallel sign-ins. The parameters are stored with each hash, so they can be raised later.
const SCRYPT = { N: 2 ** 15, r: 8, p: 3 };
const KEY_LENGTH = 64;
// Hashes written before parameters were stored use Node's defaults.
const LEGACY_SCRYPT = { N: 2 ** 14, r: 8, p: 1 };

// Secure cookies named __Host- are bound to this exact host, with no Domain and Path=/. Local
// development runs on plain http, where a Secure cookie is not reliably kept, so it uses a plain name.
const COOKIE = import.meta.dev ? 'chat_session' : '__Host-chat_session';
const SESSION_DAYS = 30;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, KEY_LENGTH, { ...SCRYPT, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  let params = LEGACY_SCRYPT;
  let saltText: string | undefined;
  let hashText: string | undefined;
  if (stored.startsWith('scrypt$')) {
    const [, n, r, p, salt, hash] = stored.split('$');
    params = { N: Number(n), r: Number(r), p: Number(p) };
    saltText = salt;
    hashText = hash;
  } else {
    [saltText, hashText] = stored.split(':');
  }
  if (!saltText || !hashText || !Number.isInteger(params.N)) return false;
  const expected = Buffer.from(hashText, 'base64url');
  const actual = await scryptAsync(password, Buffer.from(saltText, 'base64url'), expected.length, {
    ...params,
    maxmem: 64 * 1024 * 1024,
  });
  return timingSafeEqual(expected, actual);
}

// Checked when a name has no account, so an unknown name takes as long to refuse as a wrong
// password. Random bytes in the shape of a hash: it never matches, and costs one full scrypt run.
const DUMMY_HASH = ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, randomBytes(16).toString('base64url'), randomBytes(KEY_LENGTH).toString('base64url')].join('$');
export async function burnPasswordCheck(password: string): Promise<void> {
  await verifyPassword(password, DUMMY_HASH);
}

/** Compares two secrets without leaking their length or content through timing. */
export function secretsMatch(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function startSession(event: H3Event, userId: number): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  // Expired sessions are useless; clear them out whenever someone signs in.
  await db.batch([
    db.delete(schema.sessions).where(lt(schema.sessions.expiresAt, now)),
    db.insert(schema.sessions).values({ tokenHash: hashToken(token), userId, expiresAt }),
  ]);
  setCookie(event, COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: !import.meta.dev,
    path: '/',
    expires: expiresAt,
  });
}

export async function endSession(event: H3Event): Promise<void> {
  const token = getCookie(event, COOKIE);
  if (token) await db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, hashToken(token)));
  deleteCookie(event, COOKIE, { path: '/', secure: !import.meta.dev });
}

export async function currentUser(event: H3Event): Promise<{ id: number; name: string } | null> {
  const token = getCookie(event, COOKIE);
  if (!token) return null;
  const [row] = await db
    .select({ id: schema.users.id, name: schema.users.name })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(and(eq(schema.sessions.tokenHash, hashToken(token)), gt(schema.sessions.expiresAt, new Date())))
    .limit(1);
  return row ?? null;
}

export async function requireUser(event: H3Event): Promise<{ id: number; name: string }> {
  const user = await currentUser(event);
  if (!user) throw createError({ statusCode: 401, statusMessage: 'Sign in to continue.' });
  return user;
}
