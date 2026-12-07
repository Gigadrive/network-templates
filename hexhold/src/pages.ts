// Server-rendered HTML for everything but the game screen, which public scripts draw in the browser.

import { MAX_NAME_LENGTH, ROUND_LIMITS, TURN_TIMERS } from './config.js';
import type { GameRow } from './db.js';
import { BANNERS, BUILDINGS, MAX_PLAYERS, type Banner, UNITS } from './game/rules.js';

const escape = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const mark = `<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2 28.1 9v14L16 30 3.9 23V9z" fill="currentColor"/><path d="M11 21v-7l5-3.5 5 3.5v7h-3v-4h-4v4z" fill="#fff"/></svg>`;

function layout(title: string, body: string, options: { script?: string; wide?: boolean } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="same-origin">
<title>${escape(title)}</title>
<link rel="icon" href="/static/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/static/app.css">
${options.script ? `<script type="module" src="${options.script}"></script>` : ''}
</head>
<body${options.wide ? ' class="wide"' : ''}>
<header class="top"><a class="brand" href="/">${mark}<span>Hexhold</span></a></header>
${body}
<footer class="foot"><a href="https://gigadrive.de/network/templates/hexhold">A Gigadrive Network template</a></footer>
</body>
</html>`;
}

function bannerPicker(taken: Set<string>, selected: string | undefined) {
  const first = (Object.keys(BANNERS) as Banner[]).find((b) => !taken.has(b));
  const pick = selected && !taken.has(selected) ? selected : first;
  return `<fieldset class="banners"><legend>Banner</legend>${(Object.entries(BANNERS) as [Banner, (typeof BANNERS)[Banner]][])
    .map(
      ([key, banner]) => `<label class="banner${taken.has(key) ? ' taken' : ''}" style="--c:${banner.colour}">
        <input type="radio" name="banner" value="${key}"${key === pick ? ' checked' : ''}${taken.has(key) ? ' disabled' : ''} required>
        <span class="swatch"></span><span>${banner.name}</span>${taken.has(key) ? '<span class="sr-only"> (taken)</span>' : ''}
      </label>`
    )
    .join('')}</fieldset>`;
}

const nameField = (value = '') =>
  `<label class="field"><span>Your name</span><input name="name" maxlength="${MAX_NAME_LENGTH}" required autocomplete="nickname" value="${escape(value)}" placeholder="What the others will call you"></label>`;

const rules = `<section class="rules">
  <h2>How to play</h2>
  <p>Everyone starts with a Founder and a Pathfinder somewhere on an unexplored island. Players take turns in order, and each turn has a time limit. When it runs out, the turn passes on whether you played or not, so nobody waits on someone who left.</p>
  <dl>
    <dt>Explore</dt><dd>You see only what your units and holds can see. Woods and hills cost two moves to enter; sea and crags cannot be crossed.</dd>
    <dt>Expand</dt><dd>A Founder founds a hold, which claims the land around it. Your first hold is your capital.</dd>
    <dt>Exploit</dt><dd>Holds gather grain to grow and timber to build. Each one trains ${Object.values(UNITS)
      .map((u) => u.name)
      .join(', ')} or builds a ${Object.values(BUILDINGS)
      .map((b) => b.name)
      .join(' or a ')}.</dd>
    <dt>Conquer</dt><dd>Soldiers attack the unit next to them. The higher strength wins: the weaker side loses health equal to the difference, and a draw costs both one. Walk a soldier into an undefended hold to take it.</dd>
  </dl>
  <p>You win by holding every capital, or by having the highest score when the last round ends: one point per tile you claim, three per point of hold size, one per unit.</p>
</section>`;

export function homePage(form: { error?: string; name?: string; banner?: string; timer?: number; rounds?: number } = {}) {
  return layout(
    'Hexhold',
    `<main class="page">
  <section class="intro">
    <h1>Explore, expand, and take every capital.</h1>
    <p>Hexhold is a turn-based strategy game for ${2} to ${MAX_PLAYERS} players in the browser. Start a game, send the invite link, and play your turns whenever you have a minute. Close the tab and come back to the same seat any time.</p>
  </section>
  <form class="card create" method="post" action="/games">
    <h2>Start a game</h2>
    ${form.error ? `<p class="error" role="alert">${escape(form.error)}</p>` : ''}
    ${nameField(form.name)}
    ${bannerPicker(new Set(), form.banner)}
    <div class="row">
      <label class="field"><span>Time per turn</span><select name="timer">${TURN_TIMERS.map(
        (t) => `<option value="${t.seconds}"${t.seconds === (form.timer ?? 600) ? ' selected' : ''}>${t.label}</option>`
      ).join('')}</select></label>
      <label class="field"><span>Length</span><select name="rounds">${ROUND_LIMITS.map(
        (r) => `<option value="${r}"${r === (form.rounds ?? 60) ? ' selected' : ''}>${r} rounds</option>`
      ).join('')}</select></label>
    </div>
    <button class="primary" type="submit">Create game</button>
  </form>
  ${rules}
</main>`
  );
}

export function joinPage(game: GameRow, form: { error?: string; name?: string; banner?: string } = {}) {
  const host = game.seats[0]?.name ?? 'Someone';
  if (game.status !== 'lobby') {
    return messagePage('This game has started', `${host}'s game is already under way, so it takes no new players. Ask for an invite to the next one.`);
  }
  if (game.seats.length >= MAX_PLAYERS) return messagePage('This game is full', `${host}'s game already has ${MAX_PLAYERS} players.`);
  const taken = new Set<string>(game.seats.map((s) => s.banner));
  return layout(
    `Join ${host}'s game · Hexhold`,
    `<main class="page narrow">
  <form class="card" method="post">
    <h1>Join ${escape(host)}'s game</h1>
    <ul class="seated">${game.seats
      .map((s) => `<li><span class="dot" style="--c:${BANNERS[s.banner].colour}"></span>${escape(s.name)}</li>`)
      .join('')}</ul>
    ${form.error ? `<p class="error" role="alert">${escape(form.error)}</p>` : ''}
    ${nameField(form.name)}
    ${bannerPicker(taken, form.banner)}
    <button class="primary" type="submit">Take a seat</button>
    <p class="hint">You get a private link to your seat. Keep it: it is the only way back into the game.</p>
  </form>
</main>`
  );
}

export function playPage(token: string) {
  return layout(
    'Hexhold',
    `<main id="game" class="game" data-token="${escape(token)}">
  <div class="loading">Loading the game…</div>
</main>
<noscript><p class="page">Hexhold needs JavaScript to draw the map.</p></noscript>`,
    { script: '/assets/client/play.js', wide: true }
  );
}

export function messagePage(title: string, text: string) {
  return layout(
    `${title} · Hexhold`,
    `<main class="page narrow"><section class="card"><h1>${escape(title)}</h1><p>${escape(text)}</p><p><a href="/">Start a game of your own</a></p></section></main>`
  );
}
