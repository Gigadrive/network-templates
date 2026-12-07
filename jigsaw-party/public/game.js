// The table: draws the pieces, moves them with mouse or touch, and keeps in step with the
// other players over one WebSocket.
//
// The server decides where pieces lie and whether they fit (src/rooms.ts). This page moves a
// piece straight away while you drag it, tells the server, and applies what the server says
// about everyone else's pieces as it arrives.

import { ART_HEIGHT, ART_WIDTH, drawArt, random } from './art.js';

const PIECE_WIDTH = 100;
const MOVE_EVERY_MS = 40;
const CURSOR_EVERY_MS = 60;
/** A cursor that has not moved for this long fades away. */
const CURSOR_TTL_MS = 8000;

const table = document.getElementById('table');
const code = table.dataset.code;
const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const hitCtx = document.createElement('canvas').getContext('2d');
const statusBox = document.getElementById('status');
const progressFill = document.getElementById('progress-fill');
const progressText = document.getElementById('progress-text');
const playersList = document.getElementById('players');
const peekButton = document.getElementById('peek');
const peekImage = document.getElementById('peek-image');

// ---------------------------------------------------------------- who you are

function playerId() {
  try {
    let id = localStorage.getItem('jigsaw-player');
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem('jigsaw-player', id);
    }
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

const me = playerId();
const ADJECTIVES = ['Quick', 'Quiet', 'Lucky', 'Clever', 'Sunny', 'Brave', 'Calm', 'Bright'];
const ANIMALS = ['Otter', 'Heron', 'Lynx', 'Puffin', 'Badger', 'Wren', 'Fox', 'Finch', 'Hare', 'Seal'];

function storedName() {
  try {
    return localStorage.getItem('jigsaw-name');
  } catch {
    return null;
  }
}

function askName() {
  return new Promise((resolve) => {
    const dialog = document.getElementById('name-dialog');
    const input = document.getElementById('name');
    input.value = storedName() ?? `${ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)]} ${ANIMALS[Math.floor(Math.random() * ANIMALS.length)]}`;
    dialog.addEventListener(
      'close',
      () => {
        const name = input.value.trim().slice(0, 24) || 'Player';
        try {
          localStorage.setItem('jigsaw-name', name);
        } catch {
          // Asked again next time.
        }
        resolve(name);
      },
      { once: true }
    );
    // Escape would close the dialog without a name; the suggested one is used instead.
    dialog.showModal();
    input.select();
  });
}

// ---------------------------------------------------------------- the puzzle

/** Everything about the room that does not change while playing. Set by the first state message. */
let puzzle = null;
/** Group id → { x, y, locked, dx, dy, holder }. dx/dy is where it is drawn, easing towards x/y. */
let groups = new Map();
let members = new Map();
let pieceGroup = [];
/** Group ids, bottom to top. */
let order = [];
let players = [];
let startedAt = null;
let finishedAt = null;
const cursors = new Map();
let flash = null;

function layoutOf(cols, rows, aspect) {
  const frameWidth = cols * PIECE_WIDTH;
  const frameHeight = frameWidth / aspect;
  const margin = Math.max(frameWidth, frameHeight) * 0.6;
  return {
    cols,
    rows,
    pw: PIECE_WIDTH,
    ph: frameHeight / rows,
    frameWidth,
    frameHeight,
    table: { left: -margin, top: -margin * 0.75, right: frameWidth + margin, bottom: frameHeight + margin * 0.75 },
  };
}

/**
 * The shape of every inner edge, from the room's seed. A tab bulges to one side by `sign`, sits
 * a little off the middle by `shift`, and varies in size by `scale`, so no two pieces look alike.
 */
function edgesOf(cols, rows, seed) {
  const rand = random(seed);
  const edge = () => ({ sign: rand() < 0.5 ? -1 : 1, shift: (rand() - 0.5) * 0.12, scale: 0.9 + rand() * 0.2 });
  const horizontal = [];
  const vertical = [];
  for (let r = 0; r < rows; r++) {
    horizontal.push([]);
    vertical.push([]);
    for (let c = 0; c < cols; c++) {
      horizontal[r].push(r > 0 ? edge() : null);
      vertical[r].push(c > 0 ? edge() : null);
    }
  }
  return { horizontal, vertical };
}

/**
 * The curve of one inner edge from A to B as cubic segments [c1, c2, end], A excluded. Along the
 * edge it is straight up to the tab, which is a narrow neck and a round head.
 */
function edgeCurve(ax, ay, bx, by, edge, size) {
  const length = Math.hypot(bx - ax, by - ay);
  const ux = (bx - ax) / length;
  const uy = (by - ay) / length;
  const nx = -uy * edge.sign;
  const ny = ux * edge.sign;
  const t = size * edge.scale;
  const c = length * (0.5 + edge.shift);
  const at = (along, out) => [ax + ux * along + nx * out * t, ay + uy * along + ny * out * t];
  const a = (u) => c + u * t;
  return [
    [at(a(-0.14), 0), at(a(-0.06), 0.03), at(a(-0.09), 0.1)],
    [at(a(-0.13), 0.18), at(a(-0.15), 0.28), at(a(0), 0.28)],
    [at(a(0.15), 0.28), at(a(0.13), 0.18), at(a(0.09), 0.1)],
    [at(a(0.06), 0.03), at(a(0.14), 0), [bx, by]],
  ];
}

function reversed(start, segments) {
  const points = [start, ...segments.map((segment) => segment[2])];
  return segments.map((segment, i) => [segment[1], segment[0], points[i]]).reverse();
}

function piecePath(piece, layout, edges) {
  const { cols, rows, pw, ph } = layout;
  const c = piece % cols;
  const r = Math.floor(piece / cols);
  const x0 = c * pw;
  const y0 = r * ph;
  const x1 = x0 + pw;
  const y1 = y0 + ph;
  const size = Math.min(pw, ph);
  const path = new Path2D();
  const curve = (segments) => {
    for (const [c1, c2, end] of segments) path.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], end[0], end[1]);
  };
  path.moveTo(x0, y0);
  if (r === 0) path.lineTo(x1, y0);
  else curve(edgeCurve(x0, y0, x1, y0, edges.horizontal[r][c], size));
  if (c === cols - 1) path.lineTo(x1, y1);
  else curve(edgeCurve(x1, y0, x1, y1, edges.vertical[r][c + 1], size));
  if (r === rows - 1) path.lineTo(x0, y1);
  else curve(reversed([x0, y1], edgeCurve(x0, y1, x1, y1, edges.horizontal[r + 1][c], size)));
  if (c === 0) path.lineTo(x0, y0);
  else curve(reversed([x0, y0], edgeCurve(x0, y0, x0, y1, edges.vertical[r][c], size)));
  path.closePath();
  return path;
}

async function loadPicture(state) {
  if (state.picture === 'photo') {
    const image = new Image();
    image.decoding = 'async';
    image.src = `/r/${code}/photo`;
    await image.decode();
    peekImage.src = image.src;
    return image;
  }
  const art = document.createElement('canvas');
  art.width = ART_WIDTH;
  art.height = ART_HEIGHT;
  drawArt(art, state.picture);
  peekImage.src = art.toDataURL('image/jpeg', 0.8);
  return art;
}

/** Cuts the picture into one small image per piece, with its outline drawn on. */
function cutPieces(picture, layout, paths) {
  const { cols, pw, ph, frameWidth, frameHeight } = layout;
  const margin = Math.min(pw, ph) * 0.32;
  const pictureWidth = picture.naturalWidth ?? picture.width;
  // Pixels per table unit: as sharp as the picture allows, within reason for memory.
  const k = Math.min(2.5, Math.max(1, pictureWidth / frameWidth));
  return paths.map((path, piece) => {
    const c = piece % cols;
    const r = Math.floor(piece / cols);
    const sprite = document.createElement('canvas');
    sprite.width = Math.ceil((pw + margin * 2) * k);
    sprite.height = Math.ceil((ph + margin * 2) * k);
    const g = sprite.getContext('2d');
    g.scale(k, k);
    g.translate(margin - c * pw, margin - r * ph);
    g.save();
    g.clip(path);
    g.drawImage(picture, 0, 0, frameWidth, frameHeight);
    // A thin dark rim inside the outline and a light one just below it, so edges read on any picture.
    g.lineWidth = 2.2;
    g.strokeStyle = 'rgba(0,0,0,0.32)';
    g.stroke(path);
    g.translate(0.8, 0.8);
    g.lineWidth = 1;
    g.strokeStyle = 'rgba(255,255,255,0.28)';
    g.stroke(path);
    g.restore();
    return { canvas: sprite, x: c * pw - margin, y: r * ph - margin, w: pw + margin * 2, h: ph + margin * 2 };
  });
}

async function setUp(state) {
  const layout = layoutOf(state.cols, state.rows, state.aspect);
  const edges = edgesOf(state.cols, state.rows, state.seed);
  const paths = Array.from({ length: state.cols * state.rows }, (_, piece) => piecePath(piece, layout, edges));
  setStatus('Loading the picture…');
  const picture = await loadPicture(state);
  setStatus('');
  puzzle = { ...state, layout, paths, picture, sprites: cutPieces(picture, layout, paths), count: paths.length };
  fit();
}

function applyState(state) {
  groups = new Map();
  members = new Map();
  pieceGroup = state.pieceGroup.slice();
  for (const [id, x, y, locked, holder] of state.groups) groups.set(id, { x, y, dx: x, dy: y, locked: locked === 1, holder });
  pieceGroup.forEach((group, piece) => {
    if (!members.has(group)) members.set(group, []);
    members.get(group).push(piece);
  });
  order = [...groups.keys()].sort((a, b) => Number(groups.get(b).locked) - Number(groups.get(a).locked));
  players = state.players;
  startedAt = state.startedAt;
  finishedAt = state.finishedAt;
  drag = null;
  renderPlayers();
  renderProgress();
  if (finishedAt) showFinish();
  requestDraw();
}

function toFront(id) {
  const group = groups.get(id);
  if (!group || group.locked) return;
  const index = order.indexOf(id);
  if (index !== -1) order.splice(index, 1);
  order.push(id);
}

// ---------------------------------------------------------------- view and drawing

const view = { scale: 1, x: 0, y: 0, fitted: true };
let dpr = 1;

function resize() {
  dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  if (view.fitted) fit();
  requestDraw();
}

function fit() {
  if (!puzzle) return;
  const { table: t } = puzzle.layout;
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / (t.right - t.left), rect.height / (t.bottom - t.top)) * 0.96;
  view.scale = scale;
  view.x = rect.width / 2 - ((t.left + t.right) / 2) * scale;
  view.y = rect.height / 2 - ((t.top + t.bottom) / 2) * scale;
  view.fitted = true;
  requestDraw();
}

function zoomAt(screenX, screenY, factor) {
  const scale = Math.min(8, Math.max(0.05, view.scale * factor));
  const bx = (screenX - view.x) / view.scale;
  const by = (screenY - view.y) / view.scale;
  view.scale = scale;
  view.x = screenX - bx * scale;
  view.y = screenY - by * scale;
  view.fitted = false;
  requestDraw();
}

const toBoard = (sx, sy) => [(sx - view.x) / view.scale, (sy - view.y) / view.scale];

let drawRequested = false;
function requestDraw() {
  if (drawRequested) return;
  drawRequested = true;
  requestAnimationFrame(draw);
}

function playerById(id) {
  return players.find((player) => player.id === id);
}

function draw(now) {
  drawRequested = false;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!puzzle) return;
  let moving = false;

  // Remote moves ease in rather than jump.
  for (const group of groups.values()) {
    const ex = group.x - group.dx;
    const ey = group.y - group.dy;
    if (Math.abs(ex) > 0.3 || Math.abs(ey) > 0.3) {
      group.dx += ex * 0.35;
      group.dy += ey * 0.35;
      moving = true;
    } else {
      group.dx = group.x;
      group.dy = group.y;
    }
  }

  const { layout, sprites } = puzzle;
  const { table: t } = layout;
  ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.x, dpr * view.y);

  ctx.fillStyle = '#f7f5f1';
  ctx.strokeStyle = '#e2ddd4';
  ctx.lineWidth = 2 / view.scale;
  ctx.beginPath();
  ctx.roundRect(t.left, t.top, t.right - t.left, t.bottom - t.top, 24);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#e9e5dd';
  ctx.fillRect(0, 0, layout.frameWidth, layout.frameHeight);
  ctx.setLineDash([8, 8]);
  ctx.strokeStyle = '#c9c2b6';
  ctx.strokeRect(0, 0, layout.frameWidth, layout.frameHeight);
  ctx.setLineDash([]);

  const flashing = flash && now < flash.until ? flash.id : null;
  if (flash && !flashing) flash = null;
  if (flashing !== null) moving = true;

  // A finished puzzle is shown as the whole picture, without the seams.
  if (finishedAt) ctx.drawImage(puzzle.picture, 0, 0, layout.frameWidth, layout.frameHeight);
  for (const id of finishedAt ? [] : order) {
    const group = groups.get(id);
    const pieces = members.get(id);
    if (!group || !pieces) continue;
    const lifted = (drag && drag.id === id) || (group.holder && !group.locked);
    if (id === flashing) {
      ctx.shadowColor = 'rgba(255,255,255,0.95)';
      ctx.shadowBlur = 16 * dpr;
    } else if (lifted) {
      ctx.shadowColor = 'rgba(0,0,0,0.28)';
      ctx.shadowBlur = 14 * dpr;
      ctx.shadowOffsetY = 4 * dpr;
    }
    for (const piece of pieces) {
      const sprite = sprites[piece];
      ctx.drawImage(sprite.canvas, group.dx + sprite.x, group.dy + sprite.y, sprite.w, sprite.h);
    }
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  }

  // Everyone else's cursor, with their name, in screen space so it stays the same size.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.font = '600 12px system-ui, sans-serif';
  for (const [id, cursor] of cursors) {
    if (id === me) continue;
    const player = playerById(id);
    if (!player || !player.online || Date.now() - cursor.at > CURSOR_TTL_MS) continue;
    cursor.dx += (cursor.x - cursor.dx) * 0.4;
    cursor.dy += (cursor.y - cursor.dy) * 0.4;
    if (Math.abs(cursor.x - cursor.dx) > 0.5 || Math.abs(cursor.y - cursor.dy) > 0.5) moving = true;
    const sx = cursor.dx * view.scale + view.x;
    const sy = cursor.dy * view.scale + view.y;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx, sy + 17);
    ctx.lineTo(sx + 4.5, sy + 13);
    ctx.lineTo(sx + 11.5, sy + 12.5);
    ctx.closePath();
    ctx.fillStyle = player.color;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
    const label = player.name;
    const width = ctx.measureText(label).width + 12;
    ctx.beginPath();
    ctx.roundRect(sx + 10, sy + 16, width, 20, 10);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(label, sx + 16, sy + 30);
  }

  if (moving) requestDraw();
}

// ---------------------------------------------------------------- input

let drag = null;
let pan = null;
const touches = new Map();
let pinch = null;

function hit(bx, by) {
  const { paths, sprites } = puzzle;
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    const group = groups.get(id);
    if (!group || group.locked) continue;
    for (const piece of members.get(id) ?? []) {
      const sprite = sprites[piece];
      const lx = bx - group.x;
      const ly = by - group.y;
      if (lx < sprite.x || ly < sprite.y || lx > sprite.x + sprite.w || ly > sprite.y + sprite.h) continue;
      if (hitCtx.isPointInPath(paths[piece], lx, ly)) return id;
    }
  }
  return null;
}

function localPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return [event.clientX - rect.left, event.clientY - rect.top];
}

let lastMoveSent = 0;
let moveTimer = null;
function sendMove() {
  if (!drag) return;
  const now = performance.now();
  if (now - lastMoveSent < MOVE_EVERY_MS) {
    moveTimer ??= setTimeout(() => {
      moveTimer = null;
      sendMove();
    }, MOVE_EVERY_MS);
    return;
  }
  lastMoveSent = now;
  const group = groups.get(drag.id);
  if (group) send({ t: 'move', g: drag.id, x: group.x, y: group.y });
}

let lastCursorSent = 0;
function sendCursor(bx, by) {
  const now = performance.now();
  if (now - lastCursorSent < CURSOR_EVERY_MS) return;
  lastCursorSent = now;
  send({ t: 'cursor', x: bx, y: by });
}

function endDrag() {
  if (!drag) return;
  const group = groups.get(drag.id);
  clearTimeout(moveTimer);
  moveTimer = null;
  if (group) send({ t: 'drop', g: drag.id, x: group.x, y: group.y });
  drag = null;
  requestDraw();
}

canvas.addEventListener('pointerdown', (event) => {
  if (!puzzle) return;
  const [sx, sy] = localPoint(event);
  if (event.pointerType === 'touch') {
    touches.set(event.pointerId, [sx, sy]);
    if (touches.size === 2) {
      // A second finger turns the gesture into a pinch: whatever was being dragged is put down.
      endDrag();
      pan = null;
      const [a, b] = [...touches.values()];
      pinch = { distance: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
      return;
    }
  }
  if (event.button !== 0 || touches.size > 1) return;
  canvas.setPointerCapture(event.pointerId);
  const [bx, by] = toBoard(sx, sy);
  const id = finishedAt ? null : hit(bx, by);
  const group = id === null ? null : groups.get(id);
  if (group && (!group.holder || group.holder === me)) {
    drag = { id, pointer: event.pointerId, ox: bx - group.x, oy: by - group.y };
    group.holder = me;
    toFront(id);
    send({ t: 'grab', g: id });
    canvas.classList.add('grabbing');
  } else {
    pan = { pointer: event.pointerId, sx, sy, vx: view.x, vy: view.y };
  }
  requestDraw();
});

canvas.addEventListener('pointermove', (event) => {
  if (!puzzle) return;
  const [sx, sy] = localPoint(event);
  if (event.pointerType === 'touch' && touches.has(event.pointerId)) {
    touches.set(event.pointerId, [sx, sy]);
    if (pinch && touches.size === 2) {
      const [a, b] = [...touches.values()];
      const distance = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      view.x += mid[0] - pinch.mid[0];
      view.y += mid[1] - pinch.mid[1];
      zoomAt(mid[0], mid[1], distance / pinch.distance);
      pinch = { distance, mid };
      return;
    }
  }
  const [bx, by] = toBoard(sx, sy);
  if (drag && drag.pointer === event.pointerId) {
    const group = groups.get(drag.id);
    if (group) {
      group.x = group.dx = bx - drag.ox;
      group.y = group.dy = by - drag.oy;
      sendMove();
    }
    sendCursor(bx, by);
    requestDraw();
    return;
  }
  if (pan && pan.pointer === event.pointerId) {
    view.x = pan.vx + sx - pan.sx;
    view.y = pan.vy + sy - pan.sy;
    view.fitted = false;
    requestDraw();
    return;
  }
  if (event.pointerType === 'mouse') {
    sendCursor(bx, by);
    canvas.classList.toggle('can-grab', !finishedAt && hit(bx, by) !== null);
  }
});

function pointerEnd(event) {
  touches.delete(event.pointerId);
  if (touches.size < 2) pinch = null;
  if (drag && drag.pointer === event.pointerId) endDrag();
  if (pan && pan.pointer === event.pointerId) pan = null;
  canvas.classList.remove('grabbing');
}
canvas.addEventListener('pointerup', pointerEnd);
canvas.addEventListener('pointercancel', pointerEnd);

canvas.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    const [sx, sy] = localPoint(event);
    // Trackpad pinches arrive as wheel events with ctrlKey and small deltas.
    const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
    zoomAt(sx, sy, factor);
  },
  { passive: false }
);

document.getElementById('fit').addEventListener('click', fit);
// The header can change height (the player list wraps on a phone), so watch the canvas itself.
new ResizeObserver(resize).observe(canvas);

peekButton.addEventListener('click', () => {
  const show = peekImage.hidden;
  peekImage.hidden = !show;
  peekButton.setAttribute('aria-pressed', String(show));
});

const shareButton = document.getElementById('share');
shareButton.addEventListener('click', async () => {
  const url = `${location.origin}/r/${code}`;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Join my jigsaw', url });
    else {
      await navigator.clipboard.writeText(url);
      shareButton.textContent = 'Copied';
      setTimeout(() => (shareButton.textContent = 'Copy link'), 1600);
    }
  } catch {
    // Sharing was cancelled.
  }
});

// ---------------------------------------------------------------- what the page shows around the table

let statusTimer = null;
function setStatus(message, { flashFor } = {}) {
  clearTimeout(statusTimer);
  statusBox.textContent = message;
  statusBox.hidden = !message;
  if (message && flashFor) statusTimer = setTimeout(() => setStatus(''), flashFor);
}

function renderProgress() {
  if (!puzzle) return;
  const joins = puzzle.count - groups.size;
  const share = finishedAt ? 1 : joins / (puzzle.count - 1);
  progressFill.style.width = `${Math.round(share * 100)}%`;
  const count = document.createElement('span');
  count.className = 'count';
  count.textContent = ` · ${puzzle.count} pieces`;
  progressText.replaceChildren(finishedAt ? 'Finished' : `${Math.floor(share * 100)}%`, count);
}

function renderPlayers() {
  playersList.innerHTML = '';
  const online = players.filter((player) => player.online).sort((a, b) => b.fitted - a.fitted);
  for (const player of online.slice(0, 6)) {
    const li = document.createElement('li');
    li.title = `${player.name}: ${player.fitted} fitted`;
    const dot = document.createElement('span');
    dot.className = 'swatch';
    dot.style.background = player.color;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = player.id === me ? `${player.name} (you)` : player.name;
    const score = document.createElement('span');
    score.className = 'score';
    score.textContent = String(player.fitted);
    li.append(dot, name, score);
    playersList.append(li);
  }
  if (online.length > 6) {
    const li = document.createElement('li');
    li.textContent = `+${online.length - 6}`;
    playersList.append(li);
  }
}

function duration(from, to) {
  const seconds = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min ${s} s`;
  return `${s} seconds`;
}

function showFinish() {
  const dialog = document.getElementById('finish-dialog');
  const helpers = players.filter((player) => player.fitted > 0).length;
  document.getElementById('finish-time').textContent = startedAt
    ? `${puzzle?.count ?? ''} pieces in ${duration(startedAt, finishedAt)}${helpers > 1 ? `, by ${helpers} people` : ''}.`
    : 'All pieces are in place.';
  const list = document.getElementById('finish-scores');
  list.innerHTML = '';
  for (const player of [...players].sort((a, b) => b.fitted - a.fitted)) {
    if (player.fitted === 0) continue;
    const li = document.createElement('li');
    const dot = document.createElement('span');
    dot.className = 'swatch';
    dot.style.background = player.color;
    const name = document.createElement('span');
    name.textContent = player.id === me ? `${player.name} (you)` : player.name;
    const score = document.createElement('span');
    score.className = 'muted';
    score.textContent = `${player.fitted} ${player.fitted === 1 ? 'piece' : 'pieces'} fitted`;
    li.append(dot, name, score);
    list.append(li);
  }
  if (!dialog.open) dialog.showModal();
}
document.getElementById('finish-close').addEventListener('click', () => document.getElementById('finish-dialog').close());

// ---------------------------------------------------------------- the connection

let socket = null;
let retries = 0;
let name = null;
let inbox = Promise.resolve();

function send(message) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

async function connect() {
  let url;
  try {
    const response = await fetch(`/r/${code}/socket`, { cache: 'no-store' });
    if (response.status === 404) return setStatus('This puzzle no longer exists.');
    if (!response.ok) throw new Error(String(response.status));
    url = new URL((await response.json()).url, location.href);
    if (url.protocol === 'http:') url.protocol = 'ws:';
    if (url.protocol === 'https:') url.protocol = 'wss:';
  } catch {
    return reconnect();
  }

  socket = new WebSocket(url);
  socket.addEventListener('open', () => {
    retries = 0;
    send({ t: 'hello', player: me, name });
  });
  // Messages are handled one at a time, so the ones that arrive while the picture loads wait for it.
  socket.addEventListener('message', (event) => {
    inbox = inbox.then(() => onMessage(JSON.parse(event.data))).catch((error) => console.error(error));
  });
  socket.addEventListener('close', (event) => {
    socket = null;
    if (drag) drag = null;
    if (event.code === 4004) return setStatus('This puzzle no longer exists.');
    if (event.code === 4003) return setStatus('This puzzle is full: 16 people are already playing.');
    reconnect();
  });
}

function reconnect() {
  // The platform answers 429 or 503 while it is busy or starting; waiting a little longer each time eases off.
  setStatus('Reconnecting…');
  const delay = Math.min(10_000, 500 * 2 ** retries++);
  setTimeout(connect, delay);
}

async function onMessage(message) {
  switch (message.t) {
    case 'state':
      if (!puzzle) await setUp(message);
      setStatus('');
      applyState(message);
      break;
    case 'tick':
      for (const [id, x, y] of message.moves) {
        const group = groups.get(id);
        if (!group || drag?.id === id) continue;
        group.x = x;
        group.y = y;
        toFront(id);
      }
      for (const [id, x, y] of message.cursors) {
        const cursor = cursors.get(id);
        if (cursor) Object.assign(cursor, { x, y, at: Date.now() });
        else cursors.set(id, { x, y, dx: x, dy: y, at: Date.now() });
      }
      requestDraw();
      break;
    case 'grab': {
      const group = groups.get(message.g);
      if (!group) break;
      group.holder = message.p;
      if (message.p !== me) toFront(message.g);
      requestDraw();
      break;
    }
    case 'deny': {
      const group = groups.get(message.g);
      if (drag?.id === message.g) drag = null;
      if (group) {
        group.x = message.x;
        group.y = message.y;
        if (group.holder === me) group.holder = null;
      }
      setStatus('Someone else has that piece.', { flashFor: 1500 });
      requestDraw();
      break;
    }
    case 'drop': {
      const dropped = groups.get(message.g);
      const from = dropped ? [dropped.dx, dropped.dy] : null;
      for (const absorbed of message.absorbed) {
        const moved = members.get(absorbed) ?? [];
        for (const piece of moved) pieceGroup[piece] = message.id;
        members.set(message.id, [...(members.get(message.id) ?? []), ...moved]);
        members.delete(absorbed);
        groups.delete(absorbed);
        order = order.filter((id) => id !== absorbed);
      }
      const group = groups.get(message.id);
      if (group) {
        group.x = message.x;
        group.y = message.y;
        group.locked = message.locked;
        group.holder = null;
        // A piece that fitted nothing but the frame slides the last few units into place from
        // where it was let go; a group that joined another just takes that group's place.
        if (from && message.id === message.g) [group.dx, group.dy] = from;
        if (group.locked) order = [message.id, ...order.filter((id) => id !== message.id)];
        else toFront(message.id);
      }
      if (message.fits > 0) flash = { id: message.id, until: performance.now() + 350 };
      renderProgress();
      requestDraw();
      break;
    }
    case 'players':
      players = message.players;
      renderPlayers();
      requestDraw();
      break;
    case 'finished': {
      players = message.players;
      startedAt = message.startedAt;
      finishedAt = message.finishedAt;
      const group = groups.get(message.id);
      if (group) Object.assign(group, { x: 0, y: 0, locked: true, holder: null });
      drag = null;
      renderPlayers();
      renderProgress();
      requestDraw();
      setTimeout(showFinish, 600);
      break;
    }
    case 'error':
      setStatus(message.message, { flashFor: 3000 });
      break;
  }
}

resize();
name = storedName() ?? (await askName());
setStatus('Connecting…');
connect();
