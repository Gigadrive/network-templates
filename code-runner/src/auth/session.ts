import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { config } from '../config.js';

/**
 * A sign-in is a cookie holding a random session id and an expiry, signed with a key derived
 * from RUNNER_PASSWORD. Changing the password therefore signs everyone out.
 */
const COOKIE = 'runner_session';
const signingKey = createHmac('sha256', 'code-runner/session').update(config.password).digest();

export interface Session {
  id: string;
  expiresAt: number;
}

export type SessionRequest = Request & { session?: Session };

function sign(value: string): string {
  return createHmac('sha256', signingKey).update(value).digest('base64url');
}

function sameBytes(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

export function passwordMatches(candidate: string): boolean {
  if (!config.password) return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return sameBytes(digest(candidate), digest(config.password));
}

/** The visitor's address as the platform resolved it at the CDN, or the socket address locally. */
export function clientIp(req: Request): string {
  const header = req.headers['x-real-ip'];
  const value = Array.isArray(header) ? header[0] : header;
  return value?.trim() || req.socket.remoteAddress || 'unknown';
}

/** Addresses are stored only as keyed hashes. */
export function hashIp(ip: string): string {
  return createHmac('sha256', signingKey).update(`ip:${ip}`).digest('hex').slice(0, 32);
}

export function readSession(req: Request): Session | null {
  const cookies = req.headers.cookie?.split(';') ?? [];
  const raw = cookies
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (!raw || !config.password) return null;

  const [id, expires, signature] = raw.split('.');
  if (!id || !expires || !signature) return null;
  if (!sameBytes(Buffer.from(signature), Buffer.from(sign(`${id}.${expires}`)))) return null;

  const expiresAt = Number(expires);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return null;
  return { id, expiresAt };
}

function isLocal(req: Request): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '');
}

export function startSession(req: Request, res: Response): Session {
  const session = { id: randomUUID(), expiresAt: Date.now() + config.sessionDays * 86_400_000 };
  const value = `${session.id}.${session.expiresAt}`;
  res.cookie(COOKIE, `${value}.${sign(value)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: !isLocal(req),
    path: '/',
    expires: new Date(session.expiresAt),
  });
  return session;
}

export function endSession(req: Request, res: Response): void {
  res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'lax', secure: !isLocal(req), path: '/' });
}
