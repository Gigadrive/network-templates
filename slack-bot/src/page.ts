// GET /: the bot's home page. It walks through the setup with this deployment's
// address filled into the Slack manifest, shows which variables are still missing,
// and lists the last jobs the queue ran with their outcome, without any message
// content, so it is safe to leave public.

import { readFile } from 'node:fs/promises';
import type { Context } from 'hono';
import { html, raw } from 'hono/html';
import { aiEnabled } from './ai.js';
import { config } from './config.js';
import { counts, recentActivity, standupChannels, type Activity } from './db.js';

const PLACEHOLDER = 'https://your-app.gigadrive.app';
const TEMPLATE_URL = 'https://gigadrive.de/network/templates/slack-bot';

let manifest: Promise<string> | undefined;
const loadManifest = () => (manifest ??= readFile(new URL('../slack-manifest.yaml', import.meta.url), 'utf8'));

/** The address Slack should call: the one this page was opened on. */
function origin(c: Context): string {
  const url = new URL(c.req.url);
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() ?? url.protocol.replace(':', '');
  const host = c.req.header('x-forwarded-host')?.split(',')[0]?.trim() ?? c.req.header('host') ?? url.host;
  return `${proto}://${host}`;
}

const LABELS: Record<string, string> = {
  mention: 'Mention',
  'later.create': 'New reminder',
  'later.due': 'Reminder due',
  'later.list': 'Reminder list',
  'later.cancel': 'Cancel reminder',
  'later.snooze': 'Snooze reminder',
  'standup.save': 'Standup update',
  'standup.show': 'Standup list',
  'standup.channel': 'Standup channel',
  'standup.nudge': 'Standup nudge',
  'standup.digest': 'Standup digest',
  prune: 'Nightly cleanup',
};

const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: config.timeZone,
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function activityRow(entry: Activity) {
  const outcome =
    entry.outcome === 'failed'
      ? html`<span class="badge failed">Failed${entry.attempts > 1 ? ` (attempt ${entry.attempts})` : ''}</span>`
      : entry.outcome === 'skipped'
        ? html`<span class="muted">Nothing to do</span>`
        : '';
  return html`<li>
    <div class="row">
      <span>${LABELS[entry.kind] ?? entry.kind}</span>
      <time datetime="${entry.at.toISOString()}">${timeFormat.format(entry.at)}</time>
    </div>
    ${outcome || entry.detail ? html`<div class="detail">${outcome} ${entry.detail ? html`<code>${entry.detail}</code>` : ''}</div>` : ''}
  </li>`;
}

function step(done: boolean, title: string, body: unknown, optional = false) {
  return html`<li class="${done ? 'done' : ''}">
    <div class="step-head">
      <h3>${title}</h3>
      ${done ? html`<span class="ok">Done</span>` : html`<span class="badge ${optional ? 'optional' : 'missing'}">${optional ? 'Optional' : 'Not set'}</span>`}
    </div>
    <div class="step-body">${body}</div>
  </li>`;
}

export async function renderPage(c: Context) {
  const base = origin(c);
  const [text, activity, totals, channels] = await Promise.all([loadManifest(), recentActivity(), counts(), standupChannels()]);
  const filled = text.replaceAll(PLACEHOLDER, base);

  return c.html(html`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Team Bot</title>
  <style>
    :root { --bg: #f6f5f3; --surface: #fff; --text: #1f1d1a; --muted: #6b665f; --line: #e5e1da; --accent: #5b3a82; --accent-soft: #f1ecf7; --red: #b3261e; --red-soft: #fbeceb; --green: #2e7d4f; }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
    main { max-width: 1120px; margin: 0 auto; padding: 48px 32px 32px; }
    header { margin-bottom: 36px; }
    h1 { font-size: 28px; margin: 0 0 6px; letter-spacing: -0.01em; }
    header p { margin: 0; color: var(--muted); font-size: 16px; }
    .grid { display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr); gap: 28px; align-items: start; }
    section.card { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 24px 26px; }
    h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin: 0 0 16px; }
    ol.steps { list-style: none; margin: 0; padding: 0; counter-reset: step; }
    ol.steps > li { counter-increment: step; padding: 16px 0 16px 40px; border-top: 1px solid var(--line); position: relative; }
    ol.steps > li:first-child { border-top: 0; padding-top: 0; }
    ol.steps > li::before { content: counter(step); position: absolute; left: 0; top: 14px; width: 26px; height: 26px; border-radius: 50%; background: var(--accent-soft); color: var(--accent); font-weight: 600; font-size: 13px; display: grid; place-items: center; }
    ol.steps > li:first-child::before { top: -2px; }
    ol.steps > li.done::before { content: "✓"; background: #e8f3ec; color: var(--green); }
    .step-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
    h3 { font-size: 16px; margin: 0 0 4px; }
    .step-body { color: var(--muted); }
    .step-body p { margin: 4px 0 0; }
    .ok { color: var(--green); font-size: 13px; font-weight: 500; }
    .badge { font-size: 12px; font-weight: 500; padding: 2px 8px; border-radius: 999px; white-space: nowrap; }
    .badge.missing, .badge.failed { background: var(--red-soft); color: var(--red); }
    .badge.optional { background: #efede9; color: var(--muted); }
    code { font: 13px ui-monospace, SFMono-Regular, Menlo, monospace; background: #f1efeb; padding: 1px 5px; border-radius: 4px; color: var(--text); }
    .urls { margin: 10px 0 0; display: grid; grid-template-columns: auto 1fr; gap: 4px 14px; font-size: 14px; }
    .urls dt { color: var(--muted); }
    .urls dd { margin: 0; overflow-wrap: anywhere; }
    details { margin-top: 12px; }
    summary { cursor: pointer; color: var(--accent); font-weight: 500; }
    pre { margin: 10px 0 0; max-height: 260px; overflow: auto; background: #1f1d1a; color: #f1efeb; padding: 14px 16px; border-radius: 8px; font: 12.5px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
    button { font: inherit; font-size: 14px; font-weight: 500; color: #fff; background: var(--accent); border: 0; border-radius: 8px; padding: 8px 14px; cursor: pointer; margin-top: 12px; }
    button:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 24px; }
    .stat strong { display: block; font-size: 26px; font-weight: 600; line-height: 1.2; }
    .stat span { color: var(--muted); font-size: 13px; }
    ul.activity { list-style: none; margin: 0; padding: 0; }
    ul.activity li { padding: 10px 0; border-top: 1px solid var(--line); }
    ul.activity li:first-child { border-top: 0; padding-top: 0; }
    .row { display: flex; justify-content: space-between; gap: 12px; }
    time, .muted { color: var(--muted); font-size: 13px; white-space: nowrap; }
    .detail { margin-top: 4px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .empty { color: var(--muted); margin: 0; }
    footer { margin-top: 40px; font-size: 13px; color: var(--muted); }
    a { color: var(--accent); }
    footer a { color: inherit; }
    @media (max-width: 860px) { .grid { grid-template-columns: 1fr; } main { padding: 32px 16px; } }
  </style>
</head>
<body>
<main>
  <header>
    <h1>Team Bot</h1>
    <p>Reminders, async standups and answers when you mention it, in your Slack workspace.</p>
  </header>
  <div class="grid">
    <section class="card" aria-labelledby="setup">
      <h2 id="setup">Setup</h2>
      <ol class="steps">
        ${step(
          Boolean(config.signingSecret && config.botToken),
          'Create the Slack app',
          html`<p>At <a href="https://api.slack.com/apps?new_app=1">api.slack.com/apps</a>, choose <strong>From a manifest</strong>, pick your workspace and paste the manifest below. It already points at this address:</p>
            <dl class="urls">
              <dt>Events</dt><dd><code>${base}/slack/events</code></dd>
              <dt>Commands</dt><dd><code>${base}/slack/commands</code></dd>
              <dt>Buttons</dt><dd><code>${base}/slack/interactions</code></dd>
            </dl>
            <details>
              <summary>Show the manifest</summary>
              <pre id="manifest">${filled}</pre>
            </details>
            <button type="button" id="copy">Copy manifest</button>`
        )}
        ${step(
          Boolean(config.signingSecret),
          'Store the signing secret',
          html`<p>From <strong>Basic Information</strong> in the Slack app, as <code>SLACK_SIGNING_SECRET</code>. Until it is set, every request from Slack is refused.</p>`
        )}
        ${step(
          Boolean(config.botToken),
          'Install the app and store the bot token',
          html`<p><strong>Install to Workspace</strong>, then copy the <code>xoxb-</code> token from <strong>OAuth &amp; Permissions</strong> into <code>SLACK_BOT_TOKEN</code> and deploy again.</p>`
        )}
        ${step(
          aiEnabled(),
          'Let it answer questions',
          html`<p>An AI Gateway key in <code>AI_GATEWAY_CLIENT_ID</code> and <code>AI_GATEWAY_CLIENT_SECRET</code>. Without one, a mention gets the list of commands and the digest has no summary.</p>`,
          true
        )}
        ${step(
          channels.length > 0,
          'Pick the standup channel',
          html`<p>Run <code>/standup here</code> in the channel that should get the weekday nudge and digest.</p>`
        )}
      </ol>
    </section>
    <div>
      <section class="card" aria-labelledby="week" style="margin-bottom: 28px">
        <h2 id="week">Last 7 days</h2>
        <div class="stats">
          <div class="stat"><strong>${totals.pendingReminders}</strong><span>Reminders coming up</span></div>
          <div class="stat"><strong>${totals.standupsThisWeek}</strong><span>Standup updates</span></div>
          <div class="stat"><strong>${totals.mentionsThisWeek}</strong><span>Questions answered</span></div>
        </div>
      </section>
      <section class="card" aria-labelledby="jobs">
        <h2 id="jobs">Recent jobs</h2>
        ${activity.length
          ? html`<ul class="activity">${activity.map(activityRow)}</ul>`
          : html`<p class="empty">Nothing yet. Once Slack can reach the bot, every command, mention and schedule shows up here with its outcome.</p>`}
      </section>
    </div>
  </div>
  <footer><a href="${TEMPLATE_URL}">A Gigadrive Network template</a></footer>
</main>
<script>
  ${raw(`document.getElementById('copy').addEventListener('click', async (event) => {
    await navigator.clipboard.writeText(document.getElementById('manifest').textContent);
    event.target.textContent = 'Copied';
    setTimeout(() => { event.target.textContent = 'Copy manifest'; }, 2000);
  });`)}
</script>
</body>
</html>`);
}
