// Server-rendered HTML. The live parts (voting, the big screen) are small scripts in public/.

import type { Poll, PollSummary } from './db.js';
import { MAX_OPTION_LENGTH, MAX_OPTIONS, MAX_QUESTION_LENGTH } from './config.js';

export function escape(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

const TEMPLATE_URL = 'https://gigadrive.de/network/templates/live-poll';

function layout(title: string, body: string, options: { bodyClass?: string; scripts?: string[] } = {}): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<link rel="stylesheet" href="/app.css">
${(options.scripts ?? []).map((script) => `<script src="/${script}" defer></script>`).join('\n')}
</head>
<body class="${options.bodyClass ?? ''}">
${body}
<footer class="footer"><a href="${TEMPLATE_URL}">A Gigadrive Network template</a></footer>
</body>
</html>`;
}

function header(presenter: boolean): string {
  return `<header class="topbar">
  <a class="brand" href="/"><span class="dot"></span>Live poll</a>
  ${presenter ? '<form method="post" action="/logout"><button class="link">Sign out</button></form>' : '<a href="/login">Presenter sign-in</a>'}
</header>`;
}

export function homePage(error?: string): string {
  return layout(
    'Live poll',
    `${header(false)}
<main class="narrow">
  <h1>Join a poll</h1>
  <p class="muted">Type the code shown on the screen.</p>
  <form class="card stack" method="get" action="/join">
    <label for="code">Poll code</label>
    <input id="code" name="code" class="code-input" autocomplete="off" autocapitalize="characters" maxlength="12" placeholder="K7M4QX" required>
    ${error ? `<p class="error">${escape(error)}</p>` : ''}
    <button class="primary">Join</button>
  </form>
</main>`
  );
}

export function loginPage(next: string, error?: string, configured = true): string {
  return layout(
    'Presenter sign-in · Live poll',
    `${header(false)}
<main class="narrow">
  <h1>Presenter sign-in</h1>
  ${
    configured
      ? `<form class="card stack" method="post" action="/login">
    <input type="hidden" name="next" value="${escape(next)}">
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
    ${error ? `<p class="error">${escape(error)}</p>` : ''}
    <button class="primary">Sign in</button>
  </form>`
      : `<div class="card"><p>Polls are created behind a password, and none is set yet. Set <code>PRESENTER_PASSWORD</code> for this environment and deploy again.</p></div>`
  }
</main>`
  );
}

const timeAgo = (iso: string) => {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(iso).toISOString().slice(0, 10);
};

export function dashboardPage(polls: PollSummary[], form: { question?: string; options?: string[]; error?: string } = {}): string {
  const optionInputs = Array.from({ length: MAX_OPTIONS }, (_, index) => {
    const value = form.options?.[index] ?? '';
    return `<input name="options" maxlength="${MAX_OPTION_LENGTH}" value="${escape(value)}" placeholder="Option ${index + 1}${index >= 2 ? ' (optional)' : ''}" ${index < 2 ? 'required' : ''}>`;
  }).join('\n      ');

  const rows = polls
    .map(
      (poll) => `<li class="poll-row">
      <div>
        <a class="poll-question" href="/p/${poll.code}/${poll.status === 'open' ? 'screen' : 'results'}">${escape(poll.question)}</a>
        <div class="muted small"><span class="mono">${poll.code}</span> · ${poll.votes} ${poll.votes === 1 ? 'vote' : 'votes'} · ${timeAgo(poll.createdAt)}</div>
      </div>
      <div class="row-actions">
        <span class="badge ${poll.status}">${poll.status === 'open' ? 'Open' : 'Closed'}</span>
        ${
          poll.status === 'open'
            ? `<a class="button" href="/p/${poll.code}/screen">Big screen</a>`
            : `<a class="button" href="/p/${poll.code}/results">Results</a>
        <form method="post" action="/p/${poll.code}/delete" onsubmit="return confirm('Delete this poll and its results?')"><button class="link danger">Delete</button></form>`
        }
      </div>
    </li>`
    )
    .join('\n');

  return layout(
    'Your polls · Live poll',
    `${header(true)}
<main class="columns">
  <section>
    <h1>New poll</h1>
    <form class="card stack" method="post" action="/polls">
      <label for="question">Question</label>
      <input id="question" name="question" maxlength="${MAX_QUESTION_LENGTH}" value="${escape(form.question ?? '')}" placeholder="Which topic should we cover after the break?" required>
      <label>Options</label>
      ${optionInputs}
      ${form.error ? `<p class="error">${escape(form.error)}</p>` : ''}
      <button class="primary">Create and open the big screen</button>
    </form>
  </section>
  <section>
    <h1>Your polls</h1>
    ${polls.length === 0 ? '<div class="card empty">No polls yet. Create one and its join code and QR code appear on the big screen.</div>' : `<ul class="card poll-list">${rows}</ul>`}
  </section>
</main>`
  );
}

export function votePage(poll: Poll, voterToken: string): string {
  return layout(
    `${poll.question} · Live poll`,
    `<main class="narrow vote" id="vote" data-code="${poll.code}" data-voter="${escape(voterToken)}">
  <p class="muted small mono">Poll ${poll.code}</p>
  <h1 class="vote-question">${escape(poll.question)}</h1>
  <div id="options" class="options">
    ${poll.options.map((option, index) => `<button class="option" data-option="${index}" disabled>${escape(option.label)}</button>`).join('\n    ')}
  </div>
  <div id="results" class="results" hidden></div>
  <p id="status" class="status muted" role="status">Connecting…</p>
</main>`,
    { scripts: ['live.js', 'vote.js'] }
  );
}

export function screenPage(poll: Poll, joinUrl: string, qrSvg: string, token: string | null): string {
  const { host: joinHost, pathname: joinPath } = new URL(joinUrl);
  return layout(
    `${poll.question} · Live poll`,
    `<main class="screen" id="screen" data-code="${poll.code}" data-token="${token ?? ''}">
  <section class="screen-main">
    <h1 class="screen-question">${escape(poll.question)}</h1>
    <div id="bars" class="bars">
      ${poll.options
        .map(
          (option) => `<div class="bar-row">
        <div class="bar-label"><span>${escape(option.label)}</span><span class="bar-figures"><b>0</b> · <i>0%</i></span></div>
        <div class="bar-track"><div class="bar-fill" style="width:0%"></div></div>
      </div>`
        )
        .join('\n      ')}
    </div>
    <div class="screen-meta">
      <span id="totals" class="muted">Connecting…</span>
      ${token ? '<button id="close" class="danger-button" hidden>Close poll</button>' : ''}
    </div>
  </section>
  <aside class="join-panel">
    <div class="qr">${qrSvg}</div>
    <p class="join-hint">Scan, or go to</p>
    <p class="join-url">${escape(joinHost)}<wbr>${escape(joinPath)}</p>
    <p class="join-hint">Code</p>
    <p class="join-code">${poll.code}</p>
  </aside>
</main>`,
    { bodyClass: 'screen-body', scripts: ['live.js', 'screen.js'] }
  );
}

export function resultsPage(poll: Poll, presenter: boolean): string {
  const total = poll.totalVotes;
  const winner = Math.max(...poll.options.map((option) => option.votes));
  return layout(
    `Results: ${poll.question} · Live poll`,
    `${header(presenter)}
<main class="narrow">
  <p class="muted small"><span class="mono">${poll.code}</span> · closed ${poll.closedAt ? timeAgo(poll.closedAt) : ''}</p>
  <h1>${escape(poll.question)}</h1>
  <div class="card results">
    ${poll.options
      .map((option) => {
        const percent = total === 0 ? 0 : Math.round((option.votes / total) * 100);
        return `<div class="bar-row${option.votes === winner && total > 0 ? ' winner' : ''}">
      <div class="bar-label"><span>${escape(option.label)}</span><span class="bar-figures"><b>${option.votes}</b> · <i>${percent}%</i></span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${percent}%"></div></div>
    </div>`;
      })
      .join('\n    ')}
    <p class="muted">${total} ${total === 1 ? 'vote' : 'votes'} in total.</p>
  </div>
</main>`
  );
}

export function messagePage(title: string, message: string, status: { presenter: boolean }): string {
  return layout(
    `${title} · Live poll`,
    `${header(status.presenter)}
<main class="narrow">
  <h1>${escape(title)}</h1>
  <div class="card"><p>${escape(message)}</p><p><a href="/">Back to the start</a></p></div>
</main>`
  );
}
