// Server-rendered HTML. The pictures, the table and everything live are scripts in public/.

import { MAX_PHOTO_BYTES, PIECE_COUNTS } from './config.js';

export function escape(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

const TEMPLATE_URL = 'https://gigadrive.de/network/templates/jigsaw-party';

function layout(title: string, body: string, options: { bodyClass?: string; scripts?: string[] } = {}): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escape(title)}</title>
<link rel="stylesheet" href="/app.css">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
${(options.scripts ?? []).map((script) => `<script type="module" src="/${script}"></script>`).join('\n')}
</head>
<body class="${options.bodyClass ?? ''}">
${body}
<footer class="footer"><a href="${TEMPLATE_URL}">A Gigadrive Network template</a></footer>
</body>
</html>`;
}

const brand = `<a class="brand" href="/"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.439 7.85c-.049.322.059.648.289.878l1.568 1.568c.47.47.706 1.087.706 1.704s-.235 1.233-.706 1.704l-1.611 1.611a.98.98 0 0 1-.837.276c-.47-.07-.802-.48-.968-.925a2.501 2.501 0 1 0-3.214 3.214c.446.166.855.497.925.968a.979.979 0 0 1-.276.837l-1.61 1.61a2.404 2.404 0 0 1-1.705.707 2.402 2.402 0 0 1-1.704-.706l-1.568-1.568a1.026 1.026 0 0 0-.877-.29c-.493.074-.84.504-1.02.968a2.5 2.5 0 1 1-3.237-3.237c.464-.18.894-.527.967-1.02a1.026 1.026 0 0 0-.289-.877l-1.568-1.568A2.402 2.402 0 0 1 1.998 12c0-.617.236-1.234.706-1.704L4.23 8.77c.24-.24.581-.353.917-.303.515.077.877.528 1.073 1.01a2.5 2.5 0 1 0 3.259-3.259c-.482-.196-.933-.558-1.01-1.073-.05-.336.062-.676.303-.917l1.525-1.525A2.402 2.402 0 0 1 12 1.998c.617 0 1.234.236 1.704.706l1.568 1.568c.23.23.556.338.877.29.493-.074.84-.504 1.02-.968a2.5 2.5 0 1 1 3.237 3.237c-.464.18-.894.527-.967 1.02Z"/></svg><span>Jigsaw party</span></a>`;

const PICTURES: [string, string][] = [
  ['dusk', 'Hills at dusk'],
  ['tiles', 'Tiles'],
  ['meadow', 'Meadow'],
  ['harbour', 'Harbour at night'],
];

export function homePage(): string {
  return layout(
    'Jigsaw party',
    `<header class="topbar">${brand}</header>
<main class="home">
  <section class="intro">
    <h1>Do a jigsaw together</h1>
    <p class="lead">Pick a picture, send the link, and everyone moves pieces on the same table at once. No accounts.</p>
  </section>
  <form id="create" class="create" novalidate>
    <fieldset>
      <legend>Picture</legend>
      <div class="pictures">
        ${PICTURES.map(
          ([id, label], index) => `<label class="picture">
          <input type="radio" name="picture" value="${id}"${index === 0 ? ' checked' : ''}>
          <canvas data-art="${id}" width="300" height="200" aria-hidden="true"></canvas>
          <span>${label}</span>
        </label>`
        ).join('')}
        <label class="picture upload">
          <input type="radio" name="picture" value="photo">
          <span class="drop" id="photo-preview"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg><em>Choose a photo</em></span>
          <span>Your photo</span>
        </label>
      </div>
      <input id="photo" type="file" accept="image/jpeg,image/png,image/webp" hidden>
    </fieldset>
    <fieldset>
      <legend>Pieces</legend>
      <div class="segmented">
        ${PIECE_COUNTS.map((count) => `<label><input type="radio" name="pieces" value="${count}"${count === 48 ? ' checked' : ''}><span>${count}</span></label>`).join('')}
      </div>
    </fieldset>
    <p class="error" id="create-error" role="alert" hidden></p>
    <button class="primary" id="create-button">Start the puzzle</button>
    <p class="hint">Photos are shrunk in your browser before they are sent, and can be up to ${MAX_PHOTO_BYTES / 1024 / 1024} MB after that. Anyone with the link can see the picture and play.</p>
  </form>
  <section class="recent" id="recent" hidden>
    <h2>Your recent puzzles</h2>
    <ul id="recent-list"></ul>
  </section>
</main>`,
    { scripts: ['home.js'] }
  );
}

export function gamePage(code: string): string {
  return layout(
    'Jigsaw party',
    `<header class="topbar game-bar">
  ${brand}
  <div class="progress" aria-live="polite"><span class="progress-bar"><span id="progress-fill"></span></span><span id="progress-text">Loading…</span></div>
  <ul class="players" id="players" aria-label="Players"></ul>
  <div class="actions">
    <button class="ghost" id="peek" aria-pressed="false" title="Show the finished picture">Peek</button>
    <button class="ghost" id="fit" title="Show the whole table">Fit</button>
    <button class="primary small" id="share">Copy link</button>
  </div>
</header>
<main class="table" id="table" data-code="${escape(code)}">
  <canvas id="board" aria-label="The puzzle table. Drag pieces to move them."></canvas>
  <img id="peek-image" alt="The finished picture" hidden>
  <p class="status" id="status" role="status" hidden></p>
</main>
<dialog id="name-dialog">
  <form method="dialog" class="stack">
    <h2>Join the puzzle</h2>
    <label for="name">Your name, as the others see it</label>
    <input id="name" maxlength="24" autocomplete="nickname" required>
    <button class="primary">Join</button>
  </form>
</dialog>
<dialog id="finish-dialog">
  <div class="stack">
    <h2>Finished</h2>
    <p class="lead" id="finish-time"></p>
    <ol class="scores" id="finish-scores"></ol>
    <div class="row">
      <button class="ghost" id="finish-close">Look at it</button>
      <a class="button primary" href="/">Start another puzzle</a>
    </div>
  </div>
</dialog>`,
    { bodyClass: 'game', scripts: ['game.js'] }
  );
}

export function messagePage(title: string, text: string): string {
  return layout(
    `${title} · Jigsaw party`,
    `<header class="topbar">${brand}</header>
<main class="narrow">
  <h1>${escape(title)}</h1>
  <p class="lead">${escape(text)}</p>
  <p><a class="button primary" href="/">Start a puzzle</a></p>
</main>`
  );
}
