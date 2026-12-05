// A single-password sign-in for the dashboard. The session cookie holds the time
// it was issued, signed with a key derived from ADMIN_PASSWORD: the server refuses
// sessions older than seven days, and changing the password signs everyone out.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.js';

const SESSION_MS = 7 * 24 * 60 * 60 * 1000;

/** Over HTTPS the `__Host-` prefix makes the browser refuse the cookie unless it is Secure, on `/`, with no Domain. */
const cookieName = (req: Request) => (req.secure ? '__Host-relay_session' : 'relay_session');

const sha256 = (value: string) => createHash('sha256').update(value).digest();

function sessionSignature(issuedAt: string): string {
  return createHmac('sha256', sha256(`session:${config.adminPassword}`)).update(issuedAt).digest('hex');
}

/** Checks a password in constant time, and answers a wrong one only after half a second to slow down guessing. */
export async function passwordMatches(candidate: string): Promise<boolean> {
  // Comparing hashes keeps the comparison constant-time whatever the lengths.
  const ok = config.adminPassword !== null && timingSafeEqual(sha256(candidate), sha256(config.adminPassword));
  if (!ok) await new Promise((resolve) => setTimeout(resolve, 500));
  return ok;
}

export function startSession(req: Request, res: Response) {
  const issuedAt = String(Date.now());
  res.cookie(cookieName(req), `${issuedAt}.${sessionSignature(issuedAt)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    path: '/',
    maxAge: SESSION_MS,
  });
}

export function endSession(req: Request, res: Response) {
  res.clearCookie(cookieName(req), { path: '/', secure: req.secure, httpOnly: true, sameSite: 'lax' });
}

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return decodeURIComponent(value.join('='));
  }
  return null;
}

export function isSignedIn(req: Request): boolean {
  if (!config.adminPassword) return false;
  const [issuedAt, signature] = (readCookie(req, cookieName(req)) ?? '').split('.');
  if (!issuedAt || !signature || !/^\d+$/.test(issuedAt)) return false;
  const age = Date.now() - Number(issuedAt);
  if (age < 0 || age > SESSION_MS) return false;
  const expected = Buffer.from(sessionSignature(issuedAt), 'hex');
  const given = Buffer.from(signature, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Refuses a state-changing request that another site made. Every app on
 * `*.gigadrive.app` counts as the same site, so SameSite=Lax alone would let
 * another app there post to the dashboard with your cookie.
 */
export function requireSameOrigin(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const fetchSite = req.get('sec-fetch-site');
  const origin = req.get('origin');
  const allowed = fetchSite ? fetchSite === 'same-origin' : origin === `${req.protocol}://${req.get('host')}`;
  if (allowed) return next();
  res.status(403).send('Cross-origin request refused');
}

/** Sends visitors without a session to the sign-in page. */
export function requireSession(req: Request, res: Response, next: NextFunction) {
  if (isSignedIn(req)) return next();
  if (req.method === 'GET' && req.accepts('html')) res.redirect('/login');
  else res.status(401).json({ error: 'Sign in first' });
}
