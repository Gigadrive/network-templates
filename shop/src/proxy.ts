import { NextResponse, type NextRequest } from 'next/server';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Every app on *.gigadrive.app counts as the same site, so SameSite=Lax alone would let another app
 * there send requests with this shop's cookies. A request that changes something must come from
 * this origin. Next.js checks Origin on Server Actions too; this also covers Sec-Fetch-Site and
 * every other POST. Queue deliveries come from the platform, carry neither header, and are checked
 * by their signature instead.
 */
export function proxy(request: NextRequest) {
  if (SAFE_METHODS.has(request.method)) return NextResponse.next();

  const fetchSite = request.headers.get('sec-fetch-site');
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  let originHost: string | null = null;
  try {
    originHost = origin ? new URL(origin).host : null;
  } catch {
    originHost = 'invalid';
  }
  if ((fetchSite && fetchSite !== 'same-origin') || (origin && originHost !== host)) {
    return new NextResponse('Cross-site requests are not allowed.', { status: 403 });
  }
  return NextResponse.next();
}
