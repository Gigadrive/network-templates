// The presenter signs in with PRESENTER_PASSWORD. Everything below is signed with a key
// derived from it, so changing the password signs the presenter out and revokes the rest:
//
//   - the session cookie on the app's own hostname, for the dashboard and its forms;
//   - a presenter token embedded in the big-screen page, which the screen sends over its
//     socket. The socket goes to the deployment's own hostname (the sticky URL), where the
//     cookie does not travel, so the copy holding the poll checks the token instead;
//   - a socket ticket, which ties a socket to the page origin that asked for it (see server.ts).
//
// Every app on *.gigadrive.app counts as the same site as this one, so SameSite cookies alone
// do not stop another app there from posting forms here. `sameOrigin` refuses those requests.

import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.js';

const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const PRESENTER_TOKEN_MS = 12 * 60 * 60 * 1000;
const TICKET_MS = 5 * 60 * 1000;
const DEVICE_MS = 365 * 24 * 60 * 60 * 1000;
/** A voting page left open this long has to be reloaded before it can vote. */
const VOTER_TOKEN_MS = 24 * 60 * 60 * 1000;
/** Tolerates clocks a little apart between copies. */
const CLOCK_SKEW_MS = 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const sha256 = (value: string) => createHash('sha256').update(value).digest();

function sign(purpose: string, value: string): string {
  return createHmac('sha256', sha256(`${purpose}:${config.presenterPassword}`)).update(value).digest('hex');
}

/** `<issued at>.<signature>`: the server decides how old a token may be when it reads it. */
function issue(purpose: string, subject: string): string {
  const issuedAt = String(Date.now());
  return `${issuedAt}.${sign(purpose, `${subject}:${issuedAt}`)}`;
}

function verify(purpose: string, subject: string, token: string | null | undefined, maxAgeMs: number): boolean {
  if (!config.presenterPassword || !token) return false;
  const [issuedAt, signature] = token.split('.');
  const age = Date.now() - Number(issuedAt);
  if (!issuedAt || !signature || !(age > -CLOCK_SKEW_MS && age < maxAgeMs)) return false;
  const expected = Buffer.from(sign(purpose, `${subject}:${issuedAt}`), 'hex');
  const given = Buffer.from(signature, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Over HTTPS cookies take the __Host- prefix: Secure, Path=/ and no Domain, so no other host can set them. */
const cookieName = (req: Request, name: string) => (req.secure ? `__Host-${name}` : name);

function readCookie(req: Request, name: string): string | null {
  const wanted = cookieName(req, name);
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === wanted) {
      try {
        return decodeURIComponent(value.join('='));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function setCookie(req: Request, res: Response, name: string, value: string, maxAge: number) {
  res.cookie(cookieName(req, name), value, { httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/', maxAge });
}

/** True when an Origin header names exactly this host. */
function isOwnOrigin(origin: string, req: Request): boolean {
  try {
    return new URL(origin).host === req.host;
  } catch {
    return false;
  }
}

/**
 * Refuses a state-changing request that a browser sent from another site or another origin,
 * including another app on *.gigadrive.app. Requests without these headers, such as curl,
 * pass: they carry no one else's cookies.
 */
export function sameOrigin(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const site = req.get('sec-fetch-site');
  const origin = req.get('origin');
  if ((site !== undefined && site !== 'same-origin') || (origin !== undefined && !isOwnOrigin(origin, req))) {
    res.status(403).send('This request came from another site and was refused.');
    return;
  }
  next();
}

export function passwordMatches(candidate: string): boolean {
  // Comparing hashes keeps the comparison constant-time whatever the lengths.
  return config.presenterPassword !== null && timingSafeEqual(sha256(candidate), sha256(config.presenterPassword));
}

export function startSession(req: Request, res: Response) {
  setCookie(req, res, 'poll_session', issue('session', 'presenter'), SESSION_MS);
}

export function endSession(req: Request, res: Response) {
  res.clearCookie(cookieName(req, 'poll_session'), { secure: req.secure, path: '/' });
}

/** A session older than seven days is refused here, whatever the browser still sends. */
export function isPresenter(req: Request): boolean {
  return verify('session', 'presenter', readCookie(req, 'poll_session'), SESSION_MS);
}

export function requirePresenter(req: Request, res: Response, next: NextFunction) {
  if (isPresenter(req)) return next();
  if (req.method === 'GET') res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  else res.status(401).send('Sign in as the presenter first.');
}

/** A token that lets the big screen of one poll close it over its socket. */
export function presenterToken(code: string): string {
  return issue('screen', code);
}

export function isPresenterToken(code: string, token: unknown): boolean {
  return typeof token === 'string' && verify('screen', code, token, PRESENTER_TOKEN_MS);
}

/** A ticket for opening one poll's socket from one page origin, such as `https://polls.example.com`. */
export function socketTicket(code: string, origin: string): string {
  return issue('ticket', `${code}|${origin}`);
}

export function isSocketTicket(code: string, origin: string, ticket: string | null): boolean {
  return verify('ticket', `${code}|${origin}`, ticket, TICKET_MS);
}

function isDeviceId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/**
 * The voter ID for one poll, signed when the voting page is built: `<id>~<issued at>.<signature>`.
 * The socket runs on the deployment's own hostname, where the cookie does not travel, so the
 * page hands this token over in its hello and the copy holding the poll checks the signature.
 */
export function voterToken(code: string, id: string): string {
  return `${id}~${issue('voter', `${code}|${id}`)}`;
}

/** The voter ID inside a valid token for this poll, or null. */
export function voterFromToken(code: string, token: unknown): string | null {
  if (typeof token !== 'string') return null;
  const [id, signed] = token.split('~');
  return isDeviceId(id) && verify('voter', `${code}|${id}`, signed, VOTER_TOKEN_MS) ? id : null;
}

/**
 * The browser's voter ID, kept in a cookie on the app's hostname. One vote per poll is
 * allowed per ID, which stops double taps and voting again after a reload. Anyone who
 * drops the cookie gets a new ID, and with it another vote.
 */
export function deviceId(req: Request, res: Response): string {
  const existing = readCookie(req, 'poll_device');
  if (isDeviceId(existing)) return existing;
  const id = randomUUID();
  setCookie(req, res, 'poll_device', id, DEVICE_MS);
  return id;
}
