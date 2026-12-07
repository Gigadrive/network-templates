// GET /: the bot's own page. It shows the address to paste into the Discord
// Developer Portal, which variables are still missing, and the install link.
// It shows no secret, only whether each one is set.

import { Hono } from 'hono';
import { html, raw } from 'hono/html';
import { ASK_DAILY_LIMIT, config } from './config.js';

export const setupPage = new Hono();

/** View Channels and Send Messages: all the bot needs to post reminders and polls. */
const INSTALL_PERMISSIONS = 1024 + 2048;

const check = raw(
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'
);
const circle = raw(
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/></svg>'
);

interface Step {
  done: boolean;
  title: string;
  doneText: string;
  todoText: ReturnType<typeof html> | string;
}

/** The address Discord should call: this request's own host, as the visitor reached it. */
function ownOrigin(url: string, forwardedHost: string | undefined, forwardedProto: string | undefined): string {
  const parsed = new URL(url);
  const host = forwardedHost?.split(',')[0]?.trim() || parsed.host;
  const proto = forwardedProto?.split(',')[0]?.trim() || parsed.protocol.replace(':', '');
  return `${proto}://${host}`;
}

setupPage.get('/', (c) => {
  const endpoint = `${ownOrigin(c.req.url, c.req.header('x-forwarded-host'), c.req.header('x-forwarded-proto'))}/interactions`;
  const installUrl = config.applicationId
    ? `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(config.applicationId)}&scope=bot+applications.commands&permissions=${INSTALL_PERMISSIONS}&integration_type=0`
    : null;

  const steps: Step[] = [
    {
      done: config.publicKey !== null,
      title: 'Public key',
      doneText: 'Requests are checked against your application’s public key.',
      todoText: html`Set <code>DISCORD_PUBLIC_KEY</code>. Until then the bot refuses every request from Discord.`,
    },
    {
      done: config.botToken !== null,
      title: 'Bot token',
      doneText: 'Reminders can be posted when they come due.',
      todoText: html`Set <code>DISCORD_BOT_TOKEN</code> to post reminders and register the commands.`,
    },
    {
      done: config.applicationId !== null,
      title: 'Application ID',
      doneText: 'The install link below adds the bot to a server.',
      todoText: html`Set <code>DISCORD_APPLICATION_ID</code> to get an install link here.`,
    },
    {
      done: config.aiClientId !== null && config.aiClientSecret !== null,
      title: 'AI Gateway key',
      doneText: `/ask answers with ${config.askModel}.`,
      todoText: html`Optional. Set <code>AI_GATEWAY_CLIENT_ID</code> and <code>AI_GATEWAY_CLIENT_SECRET</code> to turn on <code>/ask</code>.`,
    },
  ];
  const missing = steps.filter((s) => !s.done && s.title !== 'AI Gateway key').length;

  return c.html(html`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Discord bot</title>
    <style>
      :root { --bg: #f6f6f4; --surface: #ffffff; --text: #1d1d1b; --muted: #66665f; --line: #e4e4df; --accent: #4752c4; --accent-soft: #eceefb; --ok: #2f7d4f; }
      * { box-sizing: border-box; }
      body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
      main { max-width: 760px; margin: 0 auto; padding: 56px 24px 40px; }
      h1 { font-size: 30px; line-height: 1.2; margin: 0 0 8px; letter-spacing: -0.01em; }
      h2 { font-size: 17px; margin: 0 0 14px; }
      p { margin: 0; }
      .lead { color: var(--muted); font-size: 17px; }
      section { margin-top: 40px; }
      .panel { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 22px 24px; }
      .endpoint { display: flex; gap: 10px; align-items: center; margin: 14px 0 10px; }
      .endpoint code { flex: 1; min-width: 0; overflow-x: auto; white-space: nowrap; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; font-size: 15px; }
      code { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 0.92em; }
      p code, li code { background: var(--bg); border-radius: 5px; padding: 1px 5px; }
      button, .button { font: inherit; font-size: 15px; font-weight: 600; border-radius: 8px; padding: 9px 16px; cursor: pointer; text-decoration: none; display: inline-block; }
      button { background: var(--surface); color: var(--text); border: 1px solid var(--line); }
      .button { background: var(--accent); color: #fff; border: 1px solid var(--accent); }
      .hint { color: var(--muted); font-size: 15px; }
      ul.steps { list-style: none; margin: 0; padding: 0; }
      ul.steps li { display: grid; grid-template-columns: 22px 1fr; gap: 12px; padding: 14px 0; border-top: 1px solid var(--line); }
      ul.steps li:first-child { border-top: 0; padding-top: 0; }
      ul.steps li:last-child { padding-bottom: 0; }
      .icon { padding-top: 3px; color: var(--muted); }
      .done .icon { color: var(--ok); }
      .steps strong { display: block; }
      .steps span { color: var(--muted); font-size: 15px; }
      .commands { display: grid; grid-template-columns: max-content 1fr; gap: 12px 24px; margin: 0; }
      .commands dt code { color: var(--accent); background: var(--accent-soft); border-radius: 6px; padding: 2px 8px; }
      .commands dd { margin: 0; color: var(--muted); font-size: 15px; }
      footer { margin-top: 56px; color: var(--muted); font-size: 14px; }
      footer a { color: inherit; }
      @media (max-width: 560px) { .endpoint { flex-direction: column; align-items: stretch; } .commands { grid-template-columns: 1fr; gap: 4px; } .commands dd { margin-bottom: 10px; } }
    </style>
  </head>
  <body>
    <main>
      <h1>Discord bot</h1>
      <p class="lead">
        Reminders, polls and quick answers for your server.
        ${missing === 0 ? 'Everything it needs is set.' : `${missing} ${missing === 1 ? 'setting is' : 'settings are'} still missing below.`}
      </p>

      <section>
        <div class="panel">
          <h2>Interactions endpoint</h2>
          <p class="hint">Paste this into <strong>Interactions Endpoint URL</strong> on your application’s General Information page in the Discord Developer Portal.</p>
          <div class="endpoint">
            <code id="endpoint">${endpoint}</code>
            <button type="button" id="copy">Copy</button>
          </div>
          ${installUrl
            ? html`<p class="hint" style="margin-top:18px"><a class="button" href="${installUrl}">Add to a server</a></p>`
            : ''}
        </div>
      </section>

      <section>
        <h2>Setup</h2>
        <div class="panel">
          <ul class="steps">
            ${steps.map(
              (s) => html`<li class="${s.done ? 'done' : ''}">
                <div class="icon">${s.done ? check : circle}</div>
                <div><strong>${s.title}</strong><span>${s.done ? s.doneText : s.todoText}</span></div>
              </li>`
            )}
          </ul>
        </div>
      </section>

      <section>
        <h2>Commands</h2>
        <dl class="commands">
          <dt><code>/remind</code></dt>
          <dd>Posts a reminder in the channel later: <code>in: 2h</code>, <code>1d12h</code> or <code>2w</code>, up to a year ahead.</dd>
          <dt><code>/reminders</code></dt>
          <dd>Lists your upcoming reminders and cancels one.</dd>
          <dt><code>/poll</code></dt>
          <dd>Asks the channel a question with up to five answers. Votes update the tally as they come in.</dd>
          <dt><code>/ask</code></dt>
          <dd>Answers a question with an AI model, up to ${ASK_DAILY_LIMIT} questions per person per day.</dd>
        </dl>
      </section>

      <footer><a href="https://gigadrive.de/network/templates/discord-bot">A Gigadrive Network template</a></footer>
    </main>
    <script>
      document.getElementById('copy').addEventListener('click', async (event) => {
        await navigator.clipboard.writeText(document.getElementById('endpoint').textContent);
        event.target.textContent = 'Copied';
        setTimeout(() => (event.target.textContent = 'Copy'), 1500);
      });
    </script>
  </body>
</html>`);
});
