// A single-password sign-in for the dashboard. The session cookie is signed with
// a key derived from ADMIN_PASSWORD, so changing the password signs everyone out.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.js';

const COOKIE = 'relay_session';
const SESSION_DAYS = 7;

const sha256 = (value: string) => createHash('sha256').update(value).digest();

function sessionSignature(expires: string): string {
  return createHmac('sha256', sha256(`session:${config.adminPassword}`)).update(expires).digest('hex');
}

export function passwordMatches(candidate: string): boolean {
  // Comparing hashes keeps the comparison constant-time whatever the lengths.
  return config.adminPassword !== null && timingSafeEqual(sha256(candidate), sha256(config.adminPassword));
}

export function startSession(req: Request, res: Response) {
  const expires = String(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  res.cookie(COOKIE, `${expires}.${sessionSignature(expires)}`, {
    httpOnly: true,
    // SameSite=Lax keeps the cookie off cross-site form posts, which protects the resend buttons.
    sameSite: 'lax',
    secure: req.secure,
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
  });
}

export function endSession(res: Response) {
  res.clearCookie(COOKIE);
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
  const [expires, signature] = (readCookie(req, COOKIE) ?? '').split('.');
  if (!expires || !signature || Number(expires) < Date.now()) return false;
  const expected = Buffer.from(sessionSignature(expires), 'hex');
  const given = Buffer.from(signature, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Sends visitors without a session to the sign-in page. */
export function requireSession(req: Request, res: Response, next: NextFunction) {
  if (isSignedIn(req)) return next();
  if (req.method === 'GET' && req.accepts('html')) res.redirect('/login');
  else res.status(401).json({ error: 'Sign in first' });
}
