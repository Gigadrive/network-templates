import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { isIPv6 } from 'node:net';
import type { Request, Response } from 'express';
import { config } from '../config.js';

/**
 * A sign-in is a cookie holding a random session id and the time it was issued, signed with a
 * key derived from RUNNER_PASSWORD. Changing the password therefore signs everyone out, and the
 * server refuses a session older than `config.sessionDays`, whatever the browser kept.
 */
const signingKey = createHmac('sha256', 'code-runner/session').update(config.password).digest();
const SESSION_MS = config.sessionDays * 86_400_000;

export interface Session {
  id: string;
  issuedAt: number;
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

/**
 * One visitor's key for the limits. An IPv6 visitor usually holds a whole /64, so addresses
 * count by that prefix; an IPv4-mapped IPv6 address counts as its IPv4 address.
 */
function addressKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped?.[1]) return mapped[1];
  if (!isIPv6(ip)) return ip;
  const [head = '', tail = ''] = ip.split('%')[0]!.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left;
  return `${groups
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':')}::/64`;
}

/** Addresses are stored only as keyed hashes. */
export function hashIp(ip: string): string {
  return createHmac('sha256', signingKey).update(`ip:${addressKey(ip)}`).digest('hex').slice(0, 32);
}

function isLocal(req: Request): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '');
}

/** Over HTTPS the cookie carries the `__Host-` prefix: Secure, path /, and no other host can set it. */
function cookieName(req: Request): string {
  return isLocal(req) ? 'runner_session' : '__Host-runner_session';
}

export function readSession(req: Request): Session | null {
  const name = cookieName(req);
  const raw = (req.headers.cookie?.split(';') ?? [])
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
  if (!raw || !config.password) return null;

  const [id, issued, signature] = raw.split('.');
  if (!id || !issued || !signature) return null;
  if (!sameBytes(Buffer.from(signature), Buffer.from(sign(`${id}.${issued}`)))) return null;

  const issuedAt = Number(issued);
  const age = Date.now() - issuedAt;
  if (!Number.isFinite(issuedAt) || age < 0 || age > SESSION_MS) return null;
  return { id, issuedAt };
}

export function startSession(req: Request, res: Response): Session {
  const session = { id: randomUUID(), issuedAt: Date.now() };
  const value = `${session.id}.${session.issuedAt}`;
  res.cookie(cookieName(req), `${value}.${sign(value)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: !isLocal(req),
    path: '/',
    maxAge: SESSION_MS,
  });
  return session;
}

export function endSession(req: Request, res: Response): void {
  res.clearCookie(cookieName(req), { httpOnly: true, sameSite: 'lax', secure: !isLocal(req), path: '/' });
}
