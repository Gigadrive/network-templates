// The dashboard: where each source sends its webhooks, the dead letters with a
// resend button, and the last 50 events with every attempt to deliver them.

import type { QueueMessageRecord } from '@gigadrive/sdk';
import express, { Router, type Request } from 'express';
import { endSession, isSignedIn, passwordMatches, requireSameOrigin, requireSession, startSession } from './auth.js';
import { config, isConfigured, isSource, QUEUE_NAME, SECRET_VARIABLES, SOURCE_LABELS, SOURCES } from './config.js';
import { markRequeued, prune, recentEvents, stats, type AttemptRecord, type EventRecord } from './db.js';
import { queuesApi, RELAY_HEADERS, webhooks } from './queue.js';

export const dashboard = Router();

const form = express.urlencoded({ extended: false, limit: '4kb' });

// Every form on these pages posts to the app itself; refuse posts made by other sites.
dashboard.use(requireSameOrigin);

function escape(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function ago(iso: string | null): string {
  if (!iso) return '';
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  const text =
    seconds < 60 ? `${seconds} s ago` : seconds < 3600 ? `${Math.floor(seconds / 60)} min ago` : seconds < 86400 ? `${Math.floor(seconds / 3600)} h ago` : `${Math.floor(seconds / 86400)} d ago`;
  return `<time datetime="${escape(iso)}" title="${escape(new Date(iso).toUTCString())}">${text}</time>`;
}

function bytes(size: number): string {
  return size < 1024 ? `${size} B` : size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1024 / 1024).toFixed(2)} MB`;
}

const STATUS_LABEL: Record<EventRecord['status'], string> = {
  queued: 'Queued',
  delivered: 'Delivered',
  retrying: 'Retrying',
  dead: 'Dead letter',
};

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
  :root { --bg: #f6f7f9; --card: #fff; --line: #e3e6eb; --text: #1b1f24; --muted: #5f6873; --accent: #3b5bdb; --accent-soft: #edf2ff;
          --ok: #1f7a4d; --ok-soft: #e6f4ec; --warn: #8a5a00; --warn-soft: #fff4db; --bad: #b42318; --bad-soft: #fdecea; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 1200px; margin: 0 auto; padding: 32px 24px 24px; }
  header.top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 24px; }
  h1 { font-size: 22px; font-weight: 600; margin: 0; }
  h1 small { display: block; font-size: 14px; font-weight: 400; color: var(--muted); }
  h2 { font-size: 16px; font-weight: 600; margin: 0; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 10px; margin-bottom: 20px; }
  .card > header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 18px; border-bottom: 1px solid var(--line); }
  .card > header p { margin: 2px 0 0; color: var(--muted); font-size: 14px; }
  .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin-bottom: 20px; }
  .stat { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 14px 18px; }
  .stat span { color: var(--muted); font-size: 14px; }
  .stat strong { display: block; font-size: 26px; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 10px 18px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { font-size: 13px; font-weight: 500; color: var(--muted); white-space: nowrap; }
  time, details summary { white-space: nowrap; }
  tr:last-child td { border-bottom: 0; }
  code, .mono { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 13px; }
  .muted { color: var(--muted); }
  .pill { display: inline-block; padding: 1px 9px; border-radius: 999px; font-size: 13px; font-weight: 500; white-space: nowrap; }
  .pill.delivered, .pill.ready { background: var(--ok-soft); color: var(--ok); }
  .pill.retrying, .pill.queued, .pill.missing { background: var(--warn-soft); color: var(--warn); }
  .pill.dead { background: var(--bad-soft); color: var(--bad); }
  .error { color: var(--bad); }
  button, .button { font: inherit; font-size: 14px; border: 1px solid var(--line); background: var(--card); color: var(--text); border-radius: 7px; padding: 5px 12px; cursor: pointer; }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  button:hover { border-color: var(--accent); }
  form.inline { display: inline; margin: 0; }
  .empty { padding: 28px 18px; color: var(--muted); text-align: center; }
  .flash { background: var(--accent-soft); border: 1px solid #c5d3fb; color: #213b9c; border-radius: 10px; padding: 10px 16px; margin-bottom: 20px; }
  .banner { background: var(--bad-soft); border: 1px solid #f5c2bd; color: var(--bad); border-radius: 10px; padding: 10px 16px; margin-bottom: 20px; }
  details summary { cursor: pointer; color: var(--accent); font-size: 14px; list-style: none; }
  details summary::-webkit-details-marker { display: none; }
  details ul { margin: 8px 0 0; padding: 0; list-style: none; }
  details li { font-size: 13px; padding: 3px 0; }
  .destinations { margin: 0; padding: 0; list-style: none; }
  footer { max-width: 1200px; margin: 0 auto; padding: 8px 24px 32px; color: var(--muted); font-size: 13px; }
  footer a { color: inherit; }
  .login { max-width: 380px; margin: 12vh auto 0; }
  .login form { padding: 18px; display: grid; gap: 12px; }
  .login input { font: inherit; padding: 8px 10px; border: 1px solid var(--line); border-radius: 7px; }
  .login input:focus { outline: 2px solid var(--accent-soft); border-color: var(--accent); }
  @media (max-width: 760px) { .stats { grid-template-columns: repeat(2, 1fr); } th, td { padding: 8px 10px; } .hide-sm { display: none; } }
</style>
</head>
<body>
<main>${body}</main>
<footer><a href="https://gigadrive.de/network/templates/webhook-relay">A Gigadrive Network template</a></footer>
</body>
</html>`;
}

const sourceLabel = (source: string) => (isSource(source) ? SOURCE_LABELS[source] : escape(source));

function baseUrl(req: Request): string {
  return `${req.protocol}://${req.get('host')}`;
}

// --- Sign-in -----------------------------------------------------------------

function loginPage(error: string | null): string {
  if (!config.adminPassword) {
    return page(
      'Webhook relay',
      `<section class="card login"><header><div><h2>Set a password first</h2>
       <p>The dashboard opens once <code>ADMIN_PASSWORD</code> is set. In the console, open the application's
       Settings &gt; Variables, pick the environment, tick Secret and add <code>ADMIN_PASSWORD</code>.
       Then deploy again.</p></div></header></section>`
    );
  }
  return page(
    'Sign in · Webhook relay',
    `<section class="card login">
       <header><div><h2>Webhook relay</h2><p>Sign in with the dashboard password.</p></div></header>
       <form method="post" action="/login">
         ${error ? `<div class="error">${escape(error)}</div>` : ''}
         <input type="password" name="password" placeholder="Password" autocomplete="current-password" required autofocus>
         <button class="primary" type="submit">Sign in</button>
       </form>
     </section>`
  );
}

dashboard.get('/login', (req, res) => {
  if (isSignedIn(req)) return res.redirect('/');
  res.status(config.adminPassword ? 200 : 503).send(loginPage(null));
});

dashboard.post('/login', form, async (req, res) => {
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!(await passwordMatches(password))) {
    res.status(401).send(loginPage('That password is not right.'));
    return;
  }
  startSession(req, res);
  res.redirect('/');
});

dashboard.post('/logout', (req, res) => {
  endSession(req, res);
  res.redirect('/login');
});

// --- Dashboard -----------------------------------------------------------------

async function loadDeadLetters(): Promise<{ items: QueueMessageRecord[]; total: number } | { error: string }> {
  if (!config.onPlatform) return { error: 'Dead letters live in the queue, which only a deployment has. Deploy the relay to see them.' };
  try {
    return await queuesApi().listMessages(QUEUE_NAME, { state: 'dead', limit: 50 });
  } catch (error) {
    console.error('Could not list dead letters:', error);
    return { error: 'The dead-letter list could not be loaded. Reload the page to try again.' };
  }
}

function sourcesCard(req: Request): string {
  const rows = SOURCES.map((source) => {
    const missing = [
      config.secrets[source] ? null : `<code>${SECRET_VARIABLES[source]}</code>`,
      config.destinations[source].length ? null : 'a destination',
    ].filter(Boolean);
    const state = isConfigured(source)
      ? '<span class="pill ready">Ready</span>'
      : `<span class="pill missing">Needs ${missing.join(' and ')}</span>`;
    const destinations = config.destinations[source].length
      ? `<ul class="destinations">${config.destinations[source].map((url) => `<li class="mono">${escape(url)}</li>`).join('')}</ul>`
      : '<span class="muted">None</span>';
    return `<tr><td><strong>${SOURCE_LABELS[source]}</strong></td>
      <td class="mono">${escape(baseUrl(req))}/hooks/${source}</td><td>${state}</td><td>${destinations}</td></tr>`;
  }).join('');
  return `<section class="card"><header><div><h2>Sources</h2><p>Point each provider at its endpoint. The relay checks the signature, queues the event and answers 202.</p></div></header>
    <table><thead><tr><th>Source</th><th>Endpoint</th><th>State</th><th>Forwards to</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

function deadLettersCard(dead: Awaited<ReturnType<typeof loadDeadLetters>>): string {
  const total = 'error' in dead ? 0 : dead.total;
  const resendAll =
    total > 0
      ? `<form class="inline" method="post" action="/dead-letters/resend"><button class="primary" type="submit">Resend all (${total})</button></form>`
      : '';
  let content: string;
  if ('error' in dead) {
    content = `<div class="empty">${escape(dead.error)}</div>`;
  } else if (dead.items.length === 0) {
    content = '<div class="empty">No dead letters. An event lands here when its failing destinations refuse it with a 4xx, or after 10 failed attempts.</div>';
  } else {
    content = `<table><thead><tr><th>Dead since</th><th>Source</th><th>Event</th><th>Attempts</th><th>Last error</th><th></th></tr></thead><tbody>
      ${dead.items
        .map(
          (message) => `<tr>
          <td>${ago(message.deadAt)}</td>
          <td>${sourceLabel(message.headers[RELAY_HEADERS.source] ?? 'unknown')}</td>
          <td><div>${escape(message.headers[RELAY_HEADERS.eventType] ?? 'event')}</div><div class="mono muted">${escape(message.headers[RELAY_HEADERS.eventId] ?? message.id)}</div></td>
          <td>${message.attempts}</td>
          <td class="error">${escape(message.lastError ?? '')}</td>
          <td><form class="inline" method="post" action="/dead-letters/${encodeURIComponent(message.id)}/resend"><button type="submit">Resend</button></form></td>
        </tr>`
        )
        .join('')}</tbody></table>`;
  }
  return `<section class="card"><header><div><h2>Dead letters</h2><p>Resending gives an event a fresh round of attempts. Destinations that already accepted it are skipped.</p></div>${resendAll}</header>${content}</section>`;
}

function attemptsList(attempts: AttemptRecord[]): string {
  return `<ul>${attempts
    .map(
      (attempt) => `<li><span class="${attempt.ok ? '' : 'error'}">#${attempt.attempt} ${attempt.ok ? `HTTP ${attempt.statusCode}` : escape(attempt.error)}</span>
        <span class="muted">· ${escape(new URL(attempt.destination).host)}${escape(new URL(attempt.destination).pathname)} · ${attempt.durationMs} ms · ${ago(attempt.at)}</span></li>`
    )
    .join('')}</ul>`;
}

function eventsCard(events: EventRecord[], attempts: Map<string, AttemptRecord[]>, deadIds: Set<string>): string {
  if (events.length === 0) {
    return `<section class="card"><header><div><h2>Recent deliveries</h2></div></header>
      <div class="empty">No webhooks yet. Send one to an endpoint listed under Sources and it shows up here.</div></section>`;
  }
  const rows = events
    .map((event) => {
      const status: EventRecord['status'] = deadIds.has(event.id) ? 'dead' : event.status;
      const tried = attempts.get(event.id) ?? [];
      const detail = tried.length
        ? `<details><summary>${tried.length} request${tried.length === 1 ? '' : 's'}</summary>${attemptsList(tried)}</details>`
        : '<span class="muted">Waiting for the queue</span>';
      return `<tr>
        <td>${ago(event.receivedAt)}</td>
        <td>${sourceLabel(event.source)}</td>
        <td><div>${escape(event.eventType)}</div><div class="mono muted">${escape(event.providerEventId ?? event.id)}</div></td>
        <td><span class="pill ${status}">${STATUS_LABEL[status]}</span>${status !== 'delivered' && event.lastError ? `<div class="error" style="font-size:13px;margin-top:4px">${escape(event.lastError)}</div>` : ''}</td>
        <td class="hide-sm">${event.attempts}</td>
        <td class="hide-sm">${bytes(event.sizeBytes)}</td>
        <td>${detail}</td>
      </tr>`;
    })
    .join('');
  return `<section class="card"><header><div><h2>Recent deliveries</h2><p>The last 50 events. The log keeps 30 days.</p></div></header>
    <table><thead><tr><th>Received</th><th>Source</th><th>Event</th><th>Status</th><th class="hide-sm">Attempts</th><th class="hide-sm">Size</th><th>Requests</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

dashboard.get('/', requireSession, async (req, res) => {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const [dead, recent, counts] = await Promise.all([loadDeadLetters(), recentEvents(50), stats(since), prune()]);
  const deadIds = new Set('error' in dead ? [] : dead.items.map((message) => message.id));
  const resent = Number(req.query.resent);

  res.send(
    page(
      'Webhook relay',
      `<header class="top"><h1>Webhook relay<small>Accepts signed webhooks, queues them and forwards them with retries.</small></h1>
         <form class="inline" method="post" action="/logout"><button type="submit">Sign out</button></form></header>
       ${config.destinationsError ? `<div class="banner">${escape(config.destinationsError)}</div>` : ''}
       ${Number.isInteger(resent) && resent > 0 ? `<div class="flash">Sent ${resent} dead letter${resent === 1 ? '' : 's'} back to the queue.</div>` : ''}
       <div class="stats">
         <div class="stat"><span>Received, last 24 h</span><strong>${counts.received}</strong></div>
         <div class="stat"><span>Delivered</span><strong>${counts.delivered}</strong></div>
         <div class="stat"><span>Queued or retrying</span><strong>${counts.pending}</strong></div>
         <div class="stat"><span>Dead letters</span><strong>${'error' in dead ? '–' : dead.total}</strong></div>
       </div>
       ${deadLettersCard(dead)}
       ${eventsCard(recent.events, recent.attempts, deadIds)}
       ${sourcesCard(req)}`
    )
  );
});

async function resend(ids: string[]): Promise<number> {
  if (!config.onPlatform || ids.length === 0) return 0;
  // Mark first: the redriven message can be delivered before a later update would land.
  await markRequeued(ids);
  return webhooks.redrive(ids);
}

dashboard.post('/dead-letters/resend', requireSession, async (_req, res) => {
  if (!config.onPlatform) return res.redirect('/');
  const ids: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await queuesApi().listMessages(QUEUE_NAME, { state: 'dead', limit: 100, offset });
    ids.push(...page.items.map((message) => message.id));
    if (page.items.length < 100 || ids.length >= page.total) break;
  }
  if (ids.length === 0) return res.redirect('/?resent=0');
  // Mark every listed event first, then send all dead letters back in one call.
  await markRequeued(ids);
  res.redirect(`/?resent=${await webhooks.redrive()}`);
});

dashboard.post('/dead-letters/:id/resend', requireSession, async (req, res) => {
  const id = String(req.params.id);
  if (!/^[\w-]{1,100}$/.test(id)) {
    res.status(400).send('Not a message ID');
    return;
  }
  res.redirect(`/?resent=${await resend([id])}`);
});
