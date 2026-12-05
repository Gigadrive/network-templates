import { randomUUID } from 'node:crypto';
import { fail, type Cookies } from '@sveltejs/kit';
import { GIGADRIVE_DEPLOYMENT_ID } from '$app/env/private';
import { isSignedIn, passwordConfigured, signIn, signOut } from '#lib/server/auth.ts';
import { runChecks } from '#lib/server/checks.ts';
import { db } from '#lib/server/db.ts';
import { assertPublicUrl, BlockedUrlError } from '#lib/server/url-guard.ts';
import { checksQueue } from '#lib/server/queue.ts';
import type { Actions, PageServerLoad } from './$types';

const MAX_MONITORS = 50;

export const load: PageServerLoad = async ({ cookies, url }) => {
  if (!isSignedIn(cookies, url)) {
    return { signedIn: false as const, passwordConfigured: passwordConfigured() };
  }

  const [monitorRows, checkRows] = await db().batch(
    [
      `SELECT id, name, url, expected_status, last_checked_at, last_ok, last_status_code, last_latency_ms, last_error
       FROM monitors ORDER BY name COLLATE NOCASE`,
      `SELECT c.id, m.name, c.checked_at, c.ok, c.status_code, c.latency_ms, c.error
       FROM checks c JOIN monitors m ON m.id = c.monitor_id
       ORDER BY c.checked_at DESC, c.id DESC LIMIT 20`,
    ],
    'read'
  );

  return {
    signedIn: true as const,
    deployed: Boolean(GIGADRIVE_DEPLOYMENT_ID),
    maxMonitors: MAX_MONITORS,
    monitors: monitorRows!.rows.map((row) => ({
      id: Number(row.id),
      name: String(row.name),
      url: String(row.url),
      expectedStatus: Number(row.expected_status),
      lastCheckedAt: row.last_checked_at === null ? null : Number(row.last_checked_at),
      lastOk: Boolean(row.last_ok),
      lastStatusCode: row.last_status_code === null ? null : Number(row.last_status_code),
      lastLatencyMs: row.last_latency_ms === null ? null : Number(row.last_latency_ms),
      lastError: row.last_error === null ? null : String(row.last_error),
    })),
    checks: checkRows!.rows.map((row) => ({
      id: Number(row.id),
      monitorName: String(row.name),
      checkedAt: Number(row.checked_at),
      ok: Boolean(row.ok),
      statusCode: row.status_code === null ? null : Number(row.status_code),
      latencyMs: row.latency_ms === null ? null : Number(row.latency_ms),
      error: row.error === null ? null : String(row.error),
    })),
  };
};

function requireAdmin(cookies: Cookies, url: URL) {
  return isSignedIn(cookies, url) ? null : fail(401, { error: 'Your session has ended. Sign in again.' });
}

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
}

export const actions = {
  signIn: async ({ request, cookies, url }) => {
    const form = await request.formData();
    if (!passwordConfigured()) return fail(503, { error: 'Set ADMIN_PASSWORD to use the admin page.' });
    if (!signIn(cookies, url, String(form.get('password') ?? ''))) {
      // Slow down password guessing a little; a person retyping does not notice.
      await new Promise((resolve) => setTimeout(resolve, 500));
      return fail(401, { error: 'That password is not right.' });
    }
    return { message: 'Signed in.' };
  },

  signOut: async ({ cookies, url }) => {
    signOut(cookies, url);
    return { message: 'Signed out.' };
  },

  add: async ({ request, cookies, url }) => {
    const denied = requireAdmin(cookies, url);
    if (denied) return denied;

    const form = await request.formData();
    const name = text(form, 'name');
    const rawUrl = text(form, 'url');
    const rawStatus = text(form, 'expectedStatus') || '200';
    const values = { name, url: rawUrl, expectedStatus: rawStatus };

    if (!name || name.length > 60) {
      return fail(400, { error: 'Give the monitor a name of up to 60 characters.', values });
    }
    let target: URL;
    try {
      target = new URL(rawUrl);
    } catch {
      return fail(400, { error: 'Enter a full URL, such as https://example.com/health.', values });
    }
    if (rawUrl.length > 2048) {
      return fail(400, { error: 'The URL is longer than 2048 characters.', values });
    }
    try {
      await assertPublicUrl(target);
    } catch (error) {
      // A host that does not resolve yet is allowed: its checks report the DNS failure.
      if (error instanceof BlockedUrlError) return fail(400, { error: `${error.message}.`, values });
    }
    const expectedStatus = Number(rawStatus);
    if (!Number.isInteger(expectedStatus) || expectedStatus < 100 || expectedStatus > 599) {
      return fail(400, { error: 'The expected status is a number from 100 to 599, usually 200.', values });
    }

    // Count and insert in one statement, so two quick submissions cannot pass the limit together.
    const inserted = await db().execute({
      sql: `INSERT INTO monitors (name, url, expected_status, created_at)
            SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM monitors) < ?`,
      args: [name, target.href, expectedStatus, Date.now(), MAX_MONITORS],
    });
    if (inserted.rowsAffected === 0) {
      return fail(400, { error: `You can check up to ${MAX_MONITORS} URLs. Remove one first.`, values });
    }
    return { message: `Added ${name}. It is checked on the next run.` };
  },

  remove: async ({ request, cookies, url }) => {
    const denied = requireAdmin(cookies, url);
    if (denied) return denied;

    const id = Number((await request.formData()).get('id'));
    if (!Number.isInteger(id)) return fail(400, { error: 'That monitor does not exist.' });

    // Delete the history explicitly as well, so a local SQLite file without foreign keys ends up the same.
    const results = await db().batch(
      [
        { sql: 'DELETE FROM checks WHERE monitor_id = ?', args: [id] },
        { sql: 'DELETE FROM daily_stats WHERE monitor_id = ?', args: [id] },
        { sql: 'DELETE FROM incidents WHERE monitor_id = ?', args: [id] },
        { sql: 'DELETE FROM monitors WHERE id = ?', args: [id] },
      ],
      'write'
    );
    if (results[3]!.rowsAffected === 0) return fail(404, { error: 'That monitor was already removed.' });
    return { message: 'Removed the monitor and its history.' };
  },

  checkNow: async ({ cookies, url }) => {
    const denied = requireAdmin(cookies, url);
    if (denied) return denied;

    if (!GIGADRIVE_DEPLOYMENT_ID) {
      // Running locally there is no queue to send to, so run the checks in this request instead.
      const { checked, failed } = await runChecks(`local-${randomUUID()}`);
      return { message: `Checked ${checked} monitors here, ${failed} failing. Deployed, this goes through the queue.` };
    }

    try {
      // One manual run per minute: a second click within the minute is dropped by the queue.
      const minute = Math.floor(Date.now() / 60_000);
      const sent = await checksQueue.send({ kind: 'run' }, { deduplicationKey: `manual-${minute}` });
      return {
        message: sent.deduplicated
          ? 'A check run was already queued this minute. Results appear in a few seconds.'
          : 'Check run queued. Results appear in a few seconds; reload to see them.',
      };
    } catch (error) {
      console.error('Could not queue a check run', error);
      return fail(502, { error: 'The check run could not be queued. Try again in a moment.' });
    }
  },
} satisfies Actions;
