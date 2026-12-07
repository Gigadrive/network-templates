import { timingSafeEqual } from 'node:crypto';

import type { APIRoute } from 'astro';
import { runScheduledTasks } from 'emdash/middleware';

/**
 * Called by the cron job in gigadrive.yaml every five minutes. Publishes posts
 * whose scheduled time has passed and runs EmDash's housekeeping. A Function
 * only runs while it serves requests, so this schedule is what moves a post
 * scheduled for 06:00 live when nobody is visiting the site.
 */
export const GET: APIRoute = async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  const sent = request.headers.get('authorization') ?? '';
  const expected = `Bearer ${secret}`;
  const authorized =
    Boolean(secret) &&
    sent.length === expected.length &&
    timingSafeEqual(Buffer.from(sent), Buffer.from(expected));
  if (!authorized) return new Response('Unauthorized', { status: 401 });

  const { published } = await runScheduledTasks();
  return Response.json({ published: published.length });
};
