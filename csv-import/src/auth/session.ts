import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';

const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;

/** Served over HTTPS everywhere but on your machine. */
const isLocal = (req: Request) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '');

/** `__Host-` makes the browser insist on Secure, Path=/ and no Domain, so no sibling host can set it. */
const cookieName = (req: Request) => (isLocal(req) ? 'csv_import_session' : '__Host-csv_import_session');

/**
 * The cookie holds the time it was issued and an HMAC of that time keyed by ADMIN_PASSWORD.
 * Changing the password therefore signs every browser out, and the server refuses a session
 * older than SESSION_DAYS however long the browser keeps the cookie.
 */
function sign(issuedAt: string): string {
  return createHmac('sha256', config.password).update(`csv-import session ${issuedAt}`).digest('base64url');
}

/** Hashes both sides so the comparison takes the same time whatever their lengths. */
function sameText(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

export function passwordConfigured(): boolean {
  return config.password.length > 0;
}

export function isSignedIn(req: Request): boolean {
  if (!passwordConfigured()) return false;
  const name = cookieName(req);
  const raw = (req.headers.cookie ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
  const [issuedAt, signature] = raw?.split('.') ?? [];
  if (!issuedAt || !signature || !sameText(signature, sign(issuedAt))) return false;
  const age = Date.now() - Number(issuedAt);
  return age >= 0 && age < SESSION_MS;
}

/** Checks the password; a wrong one is answered only after half a second, to slow down guessing. */
export async function signIn(req: Request, res: Response, attempt: string): Promise<boolean> {
  if (!passwordConfigured() || !sameText(attempt, config.password)) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    return false;
  }
  const issuedAt = String(Date.now());
  res.cookie(cookieName(req), `${issuedAt}.${sign(issuedAt)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: !isLocal(req),
    path: '/',
    maxAge: SESSION_MS,
  });
  return true;
}

export function signOut(req: Request, res: Response): void {
  res.clearCookie(cookieName(req), { httpOnly: true, sameSite: 'lax', secure: !isLocal(req), path: '/' });
}

/**
 * Every app on *.gigadrive.app shares that parent domain, so another app there counts as the
 * same site and SameSite=Lax would still send it this app's cookie. This refuses any request
 * that changes something unless it comes from this app's own pages. Queue deliveries are
 * server-to-server and carry their own signature, so they are left to the queue handler.
 */
export function sameOriginOnly(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.path.startsWith('/api/queues/')) return next();
  const fetchSite = req.headers['sec-fetch-site'];
  const origin = req.headers.origin;
  let foreignOrigin = false;
  if (origin) {
    try {
      foreignOrigin = new URL(origin).host !== req.headers.host;
    } catch {
      foreignOrigin = true;
    }
  }
  if ((fetchSite !== undefined && fetchSite !== 'same-origin') || foreignOrigin) {
    res.status(403).json({ message: 'Cross-origin requests are not allowed.', statusCode: 403 });
    return;
  }
  next();
}
