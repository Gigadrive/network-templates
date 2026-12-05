import type { NextFunction, Request, Response } from 'express';

/**
 * Every app on *.gigadrive.app shares that parent domain, so another app there counts as the
 * same site and SameSite=Lax alone would let it send requests with this app's cookie. Every
 * request that changes something must therefore come from this origin and be JSON.
 */
export function sameOriginJsonOnly(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();

  const fetchSite = req.headers['sec-fetch-site'];
  const origin = req.headers.origin;
  let originHost: string | null = null;
  try {
    originHost = origin ? new URL(origin).host : null;
  } catch {
    originHost = 'invalid';
  }
  if ((fetchSite !== undefined && fetchSite !== 'same-origin') || (originHost !== null && originHost !== req.headers.host)) {
    res.status(403).json({ statusCode: 403, message: 'Requests from other sites are refused.' });
    return;
  }
  if (!req.is('application/json')) {
    res.status(415).json({ statusCode: 415, message: 'Send the request as application/json' });
    return;
  }
  next();
}
