import { rollUpClicks, startOfUtcDay } from '@/lib/links';
import { safeEqual } from '@/lib/session';

// Called by the cron job in gigadrive.yaml at 00:05 UTC on production deployments.
// The scheduler sends "Authorization: Bearer <CRON_SECRET>"; anyone else gets 401.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ error: 'CRON_SECRET is not set.' }, { status: 500 });
  }
  if (!safeEqual(request.headers.get('authorization') ?? '', `Bearer ${secret}`)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Everything before today (UTC) is final, so fold it into per-day counts.
  const before = startOfUtcDay(new Date());
  const { clicks } = await rollUpClicks(before);
  console.log(`Rolled up ${clicks} clicks from before ${before.toISOString()}`);
  return Response.json({ ok: true, before: before.toISOString(), clicks });
}
