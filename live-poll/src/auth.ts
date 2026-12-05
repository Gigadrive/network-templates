// The presenter signs in with PRESENTER_PASSWORD. Two things are signed with a key
// derived from it, so changing the password revokes both:
//
//   - the session cookie on the app's own hostname, for the dashboard and its forms;
//   - a presenter token embedded in the big-screen page, which the screen sends over its
//     socket. The socket goes to the deployment's own hostname (the sticky URL), where the
//     cookie does not travel, so the copy holding the poll checks the token instead.

import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.js';

const SESSION_COOKIE = 'poll_session';
const DEVICE_COOKIE = 'poll_device';
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const PRESENTER_TOKEN_MS = 12 * 60 * 60 * 1000;
const DEVICE_MS = 365 * 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const sha256 = (value: string) => createHash('sha256').update(value).digest();

function sign(purpose: string, value: string): string {
  return createHmac('sha256', sha256(`${purpose}:${config.presenterPassword}`)).update(value).digest('hex');
}

/** Checks `<expires>.<signature>` made by `issue` for the same purpose and subject. */
function verify(purpose: string, subject: string, token: string | null | undefined): boolean {
  if (!config.presenterPassword || !token) return false;
  const [expires, signature] = token.split('.');
  if (!expires || !signature || !(Number(expires) > Date.now())) return false;
  const expected = Buffer.from(sign(purpose, `${subject}:${expires}`), 'hex');
  const given = Buffer.from(signature, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function issue(purpose: string, subject: string, lifetimeMs: number): string {
  const expires = String(Date.now() + lifetimeMs);
  return `${expires}.${sign(purpose, `${subject}:${expires}`)}`;
}

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return decodeURIComponent(value.join('='));
  }
  return null;
}

export function passwordMatches(candidate: string): boolean {
  // Comparing hashes keeps the comparison constant-time whatever the lengths.
  return config.presenterPassword !== null && timingSafeEqual(sha256(candidate), sha256(config.presenterPassword));
}

export function startSession(req: Request, res: Response) {
  res.cookie(SESSION_COOKIE, issue('session', 'presenter', SESSION_MS), {
    httpOnly: true,
    // SameSite=Lax keeps the cookie off cross-site form posts, which protects the create, close and delete forms.
    sameSite: 'lax',
    secure: req.secure,
    maxAge: SESSION_MS,
  });
}

export function endSession(res: Response) {
  res.clearCookie(SESSION_COOKIE);
}

export function isPresenter(req: Request): boolean {
  return verify('session', 'presenter', readCookie(req, SESSION_COOKIE));
}

export function requirePresenter(req: Request, res: Response, next: NextFunction) {
  if (isPresenter(req)) return next();
  if (req.method === 'GET') res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  else res.status(401).send('Sign in as the presenter first.');
}

/** A token that lets the big screen of one poll close it over its socket. */
export function presenterToken(code: string): string {
  return issue('screen', code, PRESENTER_TOKEN_MS);
}

export function isPresenterToken(code: string, token: unknown): boolean {
  return typeof token === 'string' && verify('screen', code, token);
}

export function isDeviceId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/**
 * The browser's voter ID, created on its first visit. One vote per poll is allowed per ID,
 * which stops accidental double votes and casual repeat voting, not someone who clears
 * their cookies.
 */
export function deviceId(req: Request, res: Response): string {
  const existing = readCookie(req, DEVICE_COOKIE);
  if (isDeviceId(existing)) return existing;
  const id = randomUUID();
  res.cookie(DEVICE_COOKIE, id, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: DEVICE_MS });
  return id;
}
