// The game screen. It connects to the game's socket, draws the map in SVG, and sends the
// player's actions. The server decides everything; this file only draws and asks.

import { centre, distance, neighbourSlots } from '../game/hex.js';
import {
  BANNERS,
  BUILDINGS,
  buildCost,
  buildName,
  defenceOf,
  fightOutcome,
  foundingProblem,
  MAX_HEALTH,
  reachable,
  TERRAIN,
  UNITS,
  type Action,
  type BuildKind,
  type TerrainCode,
  type UnitKind,
} from '../game/rules.js';
import type { BoardView, GameView, HoldView, ServerMessage, UnitView } from '../game/view-types.js';
import { corners, defs, EDGE_CORNERS, holdShape, R, TERRAIN_FILL } from './art.js';

const root = document.getElementById('game')!;
const token = root.dataset.token!;

let view: GameView | null = null;
let socket: WebSocket | null = null;
let connected = false;
let selection: { kind: 'unit' | 'hold' | 'tile'; id: number } | null = null;
let hoverTile: number | null = null;
let notice: string | null = null;
let clockOffset = 0;
let lastTurnKey = '';

const esc = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const colourOf = (v: GameView, seat: number) => BANNERS[v.seats.find((s) => s.seat === seat)?.banner ?? 'ember'].colour;
const nameOf = (v: GameView, seat: number) => v.seats.find((s) => s.seat === seat)?.name ?? 'Someone';
const seatLink = () => `${location.origin}/play/${token}`;

// ---------------------------------------------------------------------------------------------
// Connection
//
// Actions go to the server over HTTP and come back with the new view. Everyone else's moves
// arrive over the game's WebSocket; when no socket can be opened, the page asks every 5 seconds.

const POLL_MS = 5_000;
let pollTimer: number | null = null;

async function connect(attempt = 0): Promise<void> {
  try {
    const response = await fetch(`/play/${token}/socket`, { cache: 'no-store' });
    if (response.status === 404) return notFound();
    if (!response.ok) throw new Error(`Socket address: ${response.status}`);
    const { url } = (await response.json()) as { url: string };
    const address = url.startsWith('/') ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${url}` : url;
    const ws = new WebSocket(address);
    socket = ws;
    ws.addEventListener('open', () => {
      connected = true;
      attempt = 0;
      ws.send(JSON.stringify({ type: 'hello', token }));
      stopPolling();
      render();
    });
    ws.addEventListener('message', (event) => onMessage(JSON.parse(String(event.data)) as ServerMessage));
    ws.addEventListener('close', (event) => {
      connected = false;
      if (socket === ws) socket = null;
      if (event.code === 4001 || event.code === 4004) return notFound();
      startPolling();
      render();
      setTimeout(() => void connect(attempt + 1), Math.min(60_000, 1_000 * 2 ** attempt));
    });
  } catch {
    startPolling();
    setTimeout(() => void connect(attempt + 1), Math.min(60_000, 1_000 * 2 ** attempt));
  }
}

function notFound() {
  stopPolling();
  root.innerHTML = `<div class="loading">This seat link does not open a game.</div>`;
}

async function poll() {
  try {
    const response = await fetch(`/play/${token}/state?since=${view?.version ?? -1}`, { cache: 'no-store' });
    if (response.status === 404) return notFound();
    if (response.ok) show(((await response.json()) as { view: GameView }).view);
  } catch {
    // Offline for a moment; the next poll tries again.
  }
}

function startPolling() {
  if (pollTimer !== null) return;
  void poll();
  pollTimer = window.setInterval(() => void poll(), POLL_MS);
}

function stopPolling() {
  if (pollTimer !== null) window.clearInterval(pollTimer);
  pollTimer = null;
}

function show(next: GameView) {
  // An older view can arrive after a newer one (a socket push racing an action's answer).
  if (view && next.version < view.version) return;
  const first = !view;
  view = next;
  clockOffset = Date.parse(next.serverNow) - Date.now();
  if (selection?.kind === 'unit' && !next.board?.units.some((u) => u.id === selection!.id)) selection = null;
  if (selection?.kind === 'hold' && !next.board?.holds.some((h) => h.id === selection!.id)) selection = null;
  const board = next.board;
  // When a new turn of yours starts, pick your first unit that can move.
  const turnKey = board ? `${board.seq}` : '';
  if (board && turnKey !== lastTurnKey) {
    lastTurnKey = turnKey;
    if (board.turn === next.me && next.status === 'active') {
      const ready = board.units.find((u) => u.owner === next.me && (u.moves ?? 0) > 0);
      if (ready && !selection) selection = { kind: 'unit', id: ready.id };
    }
  }
  if (first || needsCentre) centreView();
  render();
}

function onMessage(message: ServerMessage) {
  if (message.type === 'state') show(message.view);
  else if (message.type === 'error') {
    notice = message.message;
    render();
  }
}

let busy = false;

async function act(action: Action | { type: 'start' }) {
  if (busy) return;
  busy = true;
  notice = null;
  try {
    const response = await fetch(`/play/${token}/act`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const body = (await response.json().catch(() => ({}))) as { view?: GameView | null; error?: string };
    if (body.view) show(body.view);
    if (!response.ok) notice = body.error ?? 'Something went wrong. Try again.';
  } catch {
    notice = 'Could not reach the game. Check your connection and try again.';
  } finally {
    busy = false;
  }
  if (notice) render();
}

// Every 20 seconds: keeps the socket from idling out, catches anything missed, and lets the
// server end a turn whose deadline passed long ago.
setInterval(() => {
  if (socket && connected && view) socket.send(JSON.stringify({ type: 'sync', version: view.version }));
}, 20_000);

// ---------------------------------------------------------------------------------------------
// Camera

let camera = { x: 0, y: 0, w: 900, h: 600 };
let needsCentre = true;

function mapExtent(board: BoardView) {
  const last = centre(board, board.width * board.height - 1);
  return { w: (last.x + Math.sqrt(3)) * R, h: (last.y + 2) * R };
}

function centreView() {
  const board = view?.board;
  const svg = document.getElementById('map');
  if (!board || !svg) return;
  needsCentre = false;
  const rect = svg.getBoundingClientRect();
  const aspect = rect.width > 0 && rect.height > 0 ? rect.height / rect.width : 0.66;
  const extent = mapExtent(board);
  // Fit the whole width of the map, and centre the height on the player's own land.
  const w = extent.w + R;
  const h = w * aspect;
  const mine = [...board.holds.filter((h) => h.owner === view!.me), ...board.units.filter((u) => u.owner === view!.me)];
  const focusY = mine[0] ? (centre(board, mine[0].at).y + 1) * R : extent.h / 2;
  const y = h >= extent.h ? (extent.h - h) / 2 : Math.min(Math.max(0, focusY - h / 2), extent.h - h);
  camera = { x: -R / 2, y, w, h };
}

function applyCamera() {
  document.getElementById('map')?.setAttribute('viewBox', `${camera.x} ${camera.y} ${camera.w} ${camera.h}`);
}

function zoom(factor: number, cx = camera.x + camera.w / 2, cy = camera.y + camera.h / 2) {
  const w = Math.min(2600, Math.max(260, camera.w * factor));
  const scale = w / camera.w;
  camera = { x: cx - (cx - camera.x) * scale, y: cy - (cy - camera.y) * scale, w, h: camera.h * scale };
  applyCamera();
}

// ---------------------------------------------------------------------------------------------
// What the player is looking at

function myTurn(v: GameView) {
  return v.status === 'active' && v.board?.turn === v.me;
}

function selectedUnit(v: GameView): UnitView | null {
  return selection?.kind === 'unit' ? (v.board?.units.find((u) => u.id === selection!.id) ?? null) : null;
}

function selectedHold(v: GameView): HoldView | null {
  return selection?.kind === 'hold' ? (v.board?.holds.find((h) => h.id === selection!.id) ?? null) : null;
}

/** Where the selected unit could move, and which enemies it could attack, on what the player can see. */
function options(v: GameView) {
  const board = v.board!;
  const unit = selectedUnit(v);
  if (!unit || unit.owner !== v.me || !myTurn(v) || (unit.moves ?? 0) <= 0) return { moves: new Map<number, number>(), targets: new Set<number>() };
  const moves = reachable(
    { width: board.width, height: board.height, terrain: board.terrain, units: board.units, holds: board.holds },
    { ...unit, moves: unit.moves ?? 0 }
  );
  const targets = new Set<number>();
  if (UNITS[unit.kind].soldier) {
    for (const enemy of board.units) if (enemy.owner !== v.me && distance(board, enemy.at, unit.at) === 1) targets.add(enemy.at);
  }
  return { moves, targets };
}

function fightPreview(v: GameView, attacker: UnitView, defender: UnitView) {
  const board = v.board!;
  const hold = board.holds.find((h) => h.at === defender.at) ?? null;
  const attack = UNITS[attacker.kind].strength;
  const defence = defenceOf(defender.kind, board.terrain, defender.at, hold);
  const outcome = fightOutcome(attack, defence, UNITS[defender.kind].soldier);
  const parts: string[] = [];
  const t = TERRAIN[board.terrain[defender.at] as TerrainCode];
  const bonus = [
    UNITS[defender.kind].guard ? `+${UNITS[defender.kind].guard} guard` : '',
    t?.defence ? `+${t.defence} ${t.name.toLowerCase()}` : '',
    hold ? `+${1 + (hold.buildings.includes('palisade') ? 2 : 0)} hold` : '',
  ].filter(Boolean);
  const result = !UNITS[defender.kind].soldier
    ? `The ${UNITS[defender.kind].name} is removed.`
    : [
        outcome.defenderLoses >= defender.health ? `The ${UNITS[defender.kind].name} is destroyed` : outcome.defenderLoses ? `They lose ${outcome.defenderLoses} health` : '',
        outcome.attackerLoses >= attacker.health ? `your ${UNITS[attacker.kind].name} is destroyed` : outcome.attackerLoses ? `you lose ${outcome.attackerLoses} health` : '',
      ]
        .filter(Boolean)
        .join(', ') + '.';
  parts.push(`Your ${UNITS[attacker.kind].name} ${attack} against ${UNITS[defender.kind].name} ${UNITS[defender.kind].strength}${bonus.length ? ` ${bonus.join(' ')}` : ''} = ${defence}.`);
  parts.push(result.charAt(0).toUpperCase() + result.slice(1));
  return parts.join(' ');
}

// ---------------------------------------------------------------------------------------------
// Drawing the map

function drawMap(v: GameView): string {
  const board = v.board!;
  const { moves, targets } = options(v);
  const tiles: string[] = [];
  const borders: string[] = [];
  const marks: string[] = [];
  const pieces: string[] = [];
  const labels: string[] = [];

  for (let tile = 0; tile < board.width * board.height; tile++) {
    const { x, y } = centre(board, tile);
    const cx = x * R + (Math.sqrt(3) * R) / 2;
    const cy = y * R + R;
    const code = board.terrain[tile] ?? '?';
    const points = corners(cx, cy)
      .map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`)
      .join(' ');
    const seen = board.visible[tile] === '1';
    tiles.push(
      `<g data-t="${tile}"><polygon points="${points}" fill="${TERRAIN_FILL[code] ?? TERRAIN_FILL['?']}" stroke="#00000014" stroke-width="1"/>${
        code !== '?' ? `<use href="#m-${code}" x="${cx - 15}" y="${cy - 15}" width="30" height="30"/>` : ''
      }${code !== '?' && !seen ? `<polygon points="${points}" class="fog"/>` : ''}</g>`
    );

    // Territory: a tint, and a line along every edge where the owner changes.
    const owner = board.territory[tile] ?? -1;
    if (owner >= 0) {
      const colour = colourOf(v, owner);
      tiles.push(`<polygon points="${points}" fill="${colour}" opacity=".13" pointer-events="none"/>`);
      const inner = corners(cx, cy, R - 2.2);
      neighbourSlots(board, tile).forEach((n, slot) => {
        if (n >= 0 && board.territory[n] === owner) return;
        const [a, b] = EDGE_CORNERS[slot]!;
        const [x1, y1] = inner[a]!;
        const [x2, y2] = inner[b]!;
        borders.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${colour}" stroke-width="3" stroke-linecap="round"/>`);
      });
    }

    if (moves.has(tile)) marks.push(`<polygon points="${points}" class="reach"/><circle cx="${cx}" cy="${cy}" r="4" class="reach-dot"/>`);
    if (targets.has(tile)) marks.push(`<polygon points="${corners(cx, cy, R - 3).map((p) => p.join(',')).join(' ')}" class="target"/>`);
    if (hoverTile === tile) marks.push(`<polygon points="${points}" class="hover"/>`);
  }

  for (const hold of board.holds) {
    const { x, y } = centre(board, hold.at);
    const cx = x * R + (Math.sqrt(3) * R) / 2;
    const cy = y * R + R;
    const picked = selection?.kind === 'hold' && selection.id === hold.id;
    pieces.push(`<g transform="translate(${cx} ${cy - 3})" class="${picked ? 'picked' : ''}">${picked ? `<circle r="17" class="pick-ring"/>` : ''}${holdShape(colourOf(v, hold.owner), hold.capital)}</g>`);
    labels.push(`<text x="${cx}" y="${cy + 24}" class="label">${esc(hold.name)} · ${hold.size}</text>`);
  }

  for (const unit of board.units) {
    const { x, y } = centre(board, unit.at);
    const onHold = board.holds.some((h) => h.at === unit.at);
    // A unit inside a hold sits on its upper right, clear of the hold's name.
    const cx = x * R + (Math.sqrt(3) * R) / 2 + (onHold ? 14 : 0);
    const cy = y * R + R + (onHold ? -12 : 0);
    const own = unit.owner === v.me;
    const ready = own && myTurn(v) && (unit.moves ?? 0) > 0;
    const picked = selection?.kind === 'unit' && selection.id === unit.id;
    const r = onHold ? 10 : 12;
    const pips = Array.from({ length: MAX_HEALTH }, (_, i) => `<circle cx="${(i - 1) * 5}" cy="${r + 4}" r="1.9" class="${i < unit.health ? 'pip' : 'pip empty'}"/>`).join('');
    pieces.push(`<g transform="translate(${cx} ${cy})" class="unit${own && myTurn(v) && !ready ? ' spent' : ''}" style="color:${colourOf(v, unit.owner)}">
      ${picked ? `<circle r="${r + 5}" class="pick-ring"/>` : ready ? `<circle r="${r + 3.2}" class="ready-ring"/>` : ''}
      <circle r="${r}" fill="${colourOf(v, unit.owner)}" stroke="#fff" stroke-width="2"/>
      <use href="#g-${unit.kind}" x="${-r * 0.8}" y="${-r * 0.8}" width="${r * 1.6}" height="${r * 1.6}"/>${pips}</g>`);
  }

  return `<defs>${defs}</defs><g>${tiles.join('')}</g><g pointer-events="none">${borders.join('')}${marks.join('')}</g><g pointer-events="none">${pieces.join('')}${labels.join('')}</g>`;
}

// ---------------------------------------------------------------------------------------------
// The side panel

function countdown(v: GameView): string {
  const deadline = v.board?.deadline;
  if (!deadline) return '';
  const left = Math.max(0, Math.floor((Date.parse(deadline) - (Date.now() + clockOffset)) / 1000));
  const h = Math.floor(left / 3600);
  const m = Math.floor((left % 3600) / 60);
  const s = left % 60;
  return h > 0 ? `${h} h ${String(m).padStart(2, '0')} min left` : `${m}:${String(s).padStart(2, '0')} left`;
}

function turnCard(v: GameView): string {
  const board = v.board!;
  const status = connected || pollTimer !== null ? '' : '<p class="offline">Reconnecting…</p>';
  if (v.status === 'finished') {
    return `<section class="panel turn done"><h2>Game over</h2><p>${esc(board.outcome ?? '')}</p>${status}</section>`;
  }
  const round = `Round ${board.round} of ${board.roundLimit}`;
  if (myTurn(v)) {
    const ready = board.units.filter((u) => u.owner === v.me && (u.moves ?? 0) > 0).length;
    return `<section class="panel turn mine">
      <h2>Your turn</h2>
      <p class="meta">${round} · <span data-countdown>${countdown(v)}</span></p>
      <p class="sub">${ready ? `${ready} ${ready === 1 ? 'unit can' : 'units can'} still move.` : 'Every unit has moved.'}</p>
      <div class="buttons">${ready ? '<button type="button" data-do="next">Next unit</button>' : ''}<button type="button" class="primary" data-do="end">End turn</button></div>
      ${status}
    </section>`;
  }
  return `<section class="panel turn">
    <h2><span class="dot" style="--c:${colourOf(v, board.turn)}"></span>${esc(nameOf(v, board.turn))} is playing</h2>
    <p class="meta">${round} · <span data-countdown>${countdown(v)}</span></p>
    <p class="sub">You can look around while you wait. The turn passes on when the time runs out.</p>
    ${status}
  </section>`;
}

function statRow(label: string, value: string) {
  return `<div class="stat"><span>${label}</span><strong>${value}</strong></div>`;
}

function hearts(health: number) {
  return `<span class="hearts" aria-label="${health} of ${MAX_HEALTH} health">${Array.from({ length: MAX_HEALTH }, (_, i) => `<i class="${i < health ? 'on' : ''}"></i>`).join('')}</span>`;
}

function selectionCard(v: GameView): string {
  const board = v.board!;
  const unit = selectedUnit(v);
  if (unit) {
    const info = UNITS[unit.kind];
    const own = unit.owner === v.me;
    const lines = [statRow('Strength', String(info.strength) + (info.guard ? ` (+${info.guard} when attacked)` : '')), statRow('Health', hearts(unit.health))];
    if (own) lines.splice(1, 0, statRow('Moves', `${unit.moves ?? 0} of ${info.moves}`));
    let actions = '';
    if (own && unit.kind === 'founder' && v.status === 'active') {
      const problem = foundingProblem(
        { width: board.width, height: board.height, terrain: board.terrain, holds: board.holds.map((h) => ({ ...h, grain: 0, timber: 0, build: null, capitalOf: null })) },
        v.me,
        unit.at,
        null
      ) ?? (board.territory[unit.at] !== undefined && board.territory[unit.at]! >= 0 && board.territory[unit.at] !== v.me ? 'This land belongs to another player.' : null);
      const capital = !board.players.find((p) => p.seat === v.me)?.founded;
      actions = myTurn(v)
        ? problem
          ? `<p class="sub">${esc(problem)}</p>`
          : `<button type="button" class="primary" data-do="found">${capital ? 'Found your capital here' : 'Found a hold here'}</button>`
        : '';
    }
    let targets = '';
    if (own && myTurn(v) && info.soldier && (unit.moves ?? 0) > 0) {
      const near = board.units.filter((e) => e.owner !== v.me && distance(board, e.at, unit.at) === 1);
      targets = near.length
        ? `<ul class="targets">${near.map((e) => `<li><button type="button" class="danger" data-attack="${e.at}">Attack ${esc(nameOf(v, e.owner))}'s ${UNITS[e.kind].name}</button><span>${esc(fightPreview(v, unit, e))}</span></li>`).join('')}</ul>`
        : '';
    }
    const hint = own && myTurn(v) && (unit.moves ?? 0) > 0 ? '<p class="sub">Pick a highlighted tile to move there.</p>' : '';
    return `<section class="panel pick">
      <h3><span class="dot" style="--c:${colourOf(v, unit.owner)}"></span>${info.name}${own ? '' : ` · ${esc(nameOf(v, unit.owner))}`}</h3>
      <p class="sub">${info.blurb}</p>
      ${lines.join('')}${hint}${actions}${targets}
    </section>`;
  }

  const hold = selectedHold(v);
  if (hold) {
    const head = `<h3><span class="dot" style="--c:${colourOf(v, hold.owner)}"></span>${esc(hold.name)}${hold.capital ? ' <span class="chip">Capital</span>' : ''}</h3>`;
    const built = hold.buildings.length ? hold.buildings.map((b) => BUILDINGS[b].name).join(', ') : 'Nothing yet';
    if (!hold.own) {
      return `<section class="panel pick">${head}<p class="sub">${esc(nameOf(v, hold.owner))}'s hold.</p>${statRow('Size', String(hold.size))}${statRow('Buildings', built)}</section>`;
    }
    const o = hold.own;
    const growth = o.growIn !== null ? `+${o.grainPerTurn}, grows in ${o.growIn} ${o.growIn === 1 ? 'turn' : 'turns'}` : o.grainPerTurn < 0 ? `${o.grainPerTurn}, starving` : 'not growing';
    const current = o.build
      ? `<div class="progress"><div class="bar"><i style="width:${Math.min(100, Math.round((o.timber / buildCost(o.build)) * 100))}%"></i></div><span>${buildName(o.build)}: ${Math.min(o.timber, buildCost(o.build))} of ${buildCost(o.build)} timber${
          o.doneIn !== null ? `, ready in ${o.doneIn} ${o.doneIn === 1 ? 'turn' : 'turns'}` : o.build === 'founder' && hold.size < 2 ? ', needs size 2' : ''
        }</span></div>`
      : '<p class="sub">Nothing is being built. Timber is saved for the next order.</p>';
    const choices: BuildKind[] = [...(Object.keys(UNITS) as UnitKind[]), ...(Object.keys(BUILDINGS) as (keyof typeof BUILDINGS)[]).filter((b) => !hold.buildings.includes(b))];
    const list = choices
      .map((item) => {
        const turns = Math.max(1, Math.ceil(buildCost(item) / Math.max(1, o.timberPerTurn)));
        const picked = o.build === item;
        return `<button type="button" class="choice${picked ? ' on' : ''}" data-build="${item}" ${myTurn(v) ? '' : 'disabled'} aria-pressed="${picked}">
          <strong>${buildName(item)}</strong><span>${buildCost(item)} timber · ${turns} ${turns === 1 ? 'turn' : 'turns'}</span></button>`;
      })
      .join('');
    return `<section class="panel pick">${head}
      ${statRow('Size', String(hold.size))}
      ${statRow('Grain', growth)}
      ${statRow('Timber', `+${o.timberPerTurn} per turn`)}
      ${statRow('Buildings', built)}
      ${current}
      <h4>Build</h4>${myTurn(v) ? '' : '<p class="sub">You can change orders on your turn.</p>'}
      <div class="choices">${list}</div>
    </section>`;
  }

  if (selection?.kind === 'tile') {
    const code = board.terrain[selection.id] as TerrainCode | '?';
    if (code === '?') return `<section class="panel pick"><h3>Unexplored</h3><p class="sub">Send a unit closer to see what is there.</p></section>`;
    const t = TERRAIN[code];
    return `<section class="panel pick"><h3>${t.name}</h3>
      ${statRow('Yields', `${t.grain} grain, ${t.timber} timber`)}
      ${statRow('Moving in', t.cost === null ? 'Impassable' : `${t.cost} ${t.cost === 1 ? 'move' : 'moves'}`)}
      ${t.defence ? statRow('Defence', `+${t.defence}`) : ''}
    </section>`;
  }

  return `<section class="panel pick quiet"><p class="sub">Select a unit or a hold on the map. Drag to look around; scroll or use the buttons to zoom.</p></section>`;
}

function playersCard(v: GameView): string {
  const board = v.board!;
  return `<section class="panel"><h4>Players</h4><table class="players"><tbody>${board.players
    .map(
      (p) => `<tr class="${p.eliminated ? 'out' : ''}${board.turn === p.seat && v.status === 'active' ? ' now' : ''}">
        <td><span class="dot" style="--c:${BANNERS[p.banner].colour}"></span>${esc(p.name)}${p.seat === v.me ? ' <span class="you">you</span>' : ''}${p.eliminated ? ' <span class="chip">out</span>' : ''}${board.winner === p.seat ? ' <span class="chip win">winner</span>' : ''}</td>
        <td>${p.holds} ${p.holds === 1 ? 'hold' : 'holds'}</td><td class="num">${p.score}</td></tr>`
    )
    .join('')}</tbody></table></section>`;
}

function logCard(v: GameView): string {
  const entries = v.board!.log.slice(0, 14);
  return `<section class="panel"><h4>Chronicle</h4>${
    entries.length ? `<ol class="log">${entries.map((e) => `<li><span>R${e.round}</span>${esc(e.text)}</li>`).join('')}</ol>` : '<p class="sub">Nothing has happened yet.</p>'
  }</section>`;
}

function seatCard() {
  return `<details class="panel seat"><summary>Your seat link</summary><p class="sub">This address is your seat. Open it on any device to carry on; anyone with it can play as you.</p>
    <div class="copy"><input readonly value="${esc(seatLink())}" aria-label="Your seat link"><button type="button" data-copy="${esc(seatLink())}">Copy</button></div></details>`;
}

function lobby(v: GameView): string {
  const host = v.me === 0;
  const invite = `${location.origin}${v.invitePath}`;
  const timer = v.turnSeconds >= 86400 ? '1 day' : v.turnSeconds >= 3600 ? `${v.turnSeconds / 3600} hour` : `${v.turnSeconds / 60} minutes`;
  return `<div class="lobby">
    <section class="card">
      <h1>Waiting for players</h1>
      <p>Send the invite link to up to ${6 - v.seats.length} more ${6 - v.seats.length === 1 ? 'player' : 'players'}. Each one picks a name and a banner and gets a seat of their own.</p>
      <div class="copy"><input readonly value="${esc(invite)}" aria-label="Invite link"><button type="button" data-copy="${esc(invite)}">Copy invite</button></div>
      <ul class="seated">${v.seats
        .map((s) => `<li><span class="dot" style="--c:${BANNERS[s.banner].colour}"></span>${esc(s.name)}${s.seat === 0 ? ' <span class="chip">host</span>' : ''}${s.seat === v.me ? ' <span class="you">you</span>' : ''}</li>`)
        .join('')}</ul>
      <p class="sub">${timer} per turn · ${v.roundLimit} rounds</p>
      ${
        host
          ? `<button type="button" class="primary" data-do="start" ${v.seats.length < 2 ? 'disabled' : ''}>Start the game</button>${v.seats.length < 2 ? '<p class="sub">You need at least one other player.</p>' : ''}`
          : `<p>Waiting for ${esc(v.seats[0]?.name ?? 'the host')} to start the game.</p>`
      }
      ${notice ? `<p class="error" role="alert">${esc(notice)}</p>` : ''}
      ${connected || pollTimer !== null ? '' : '<p class="offline">Reconnecting…</p>'}
    </section>
    <section class="card">
      <h2>Your seat link</h2>
      <p class="sub">This page's address is your seat. Bookmark it or copy it somewhere safe: it is the only way back into the game, and anyone who has it can play as you.</p>
      <div class="copy"><input readonly value="${esc(seatLink())}" aria-label="Your seat link"><button type="button" data-copy="${esc(seatLink())}">Copy</button></div>
    </section>
  </div>`;
}

// ---------------------------------------------------------------------------------------------
// Rendering

let shellReady = false;

function render() {
  if (!view) return;
  const v = view;
  document.title = v.status === 'active' && myTurn(v) ? 'Your turn · Hexhold' : 'Hexhold';
  if (v.status === 'lobby' || !v.board) {
    shellReady = false;
    root.innerHTML = lobby(v);
    return;
  }
  if (!shellReady) {
    root.innerHTML = `<div class="shell">
      <section class="board">
        <svg id="map" role="img" aria-label="The map" xmlns="http://www.w3.org/2000/svg"></svg>
        <div class="zoom"><button type="button" data-zoom="in" aria-label="Zoom in">+</button><button type="button" data-zoom="out" aria-label="Zoom out">−</button><button type="button" data-zoom="home" aria-label="Centre on your land">⌂</button></div>
        <div class="hoverinfo" id="hoverinfo" hidden></div>
      </section>
      <aside class="side" id="side"></aside>
    </div>`;
    shellReady = true;
    bindMap();
    if (needsCentre) centreView();
  }
  document.getElementById('map')!.innerHTML = drawMap(v);
  applyCamera();
  document.getElementById('side')!.innerHTML = `${turnCard(v)}${notice ? `<p class="error panel" role="alert">${esc(notice)}</p>` : ''}${selectionCard(v)}${playersCard(v)}${logCard(v)}${seatCard()}`;
  updateHover();
}

function updateHover() {
  const box = document.getElementById('hoverinfo');
  if (!box || !view?.board) return;
  const v = view;
  const unit = selectedUnit(v);
  const target = hoverTile !== null ? v.board!.units.find((u) => u.at === hoverTile && u.owner !== v.me) : undefined;
  if (unit && target && options(v).targets.has(target.at)) {
    box.textContent = fightPreview(v, unit, target);
    box.hidden = false;
    return;
  }
  if (hoverTile !== null && v.board!.terrain[hoverTile] !== '?') {
    const t = TERRAIN[v.board!.terrain[hoverTile] as TerrainCode];
    const hold = v.board!.holds.find((h) => h.at === hoverTile);
    const left = options(v).moves.get(hoverTile);
    box.textContent = [hold ? `${hold.name} (${nameOf(v, hold.owner)})` : '', t.name, left !== undefined ? `${left} ${left === 1 ? 'move' : 'moves'} left after` : '']
      .filter(Boolean)
      .join(' · ');
    box.hidden = false;
    return;
  }
  box.hidden = true;
}

// ---------------------------------------------------------------------------------------------
// Input

function clickTile(tile: number) {
  const v = view;
  if (!v?.board) return;
  const board = v.board;
  notice = null;
  const unit = selectedUnit(v);
  if (unit && unit.owner === v.me && myTurn(v)) {
    const { moves, targets } = options(v);
    if (targets.has(tile)) return void act({ type: 'attack', unit: unit.id, target: tile });
    if (moves.has(tile)) return void act({ type: 'move', unit: unit.id, to: tile });
  }
  const unitHere = board.units.find((u) => u.at === tile);
  const holdHere = board.holds.find((h) => h.at === tile);
  // A second click on a tile with both a unit and a hold switches between them.
  if (unitHere && holdHere) {
    selection = selection?.kind === 'unit' && selection.id === unitHere.id ? { kind: 'hold', id: holdHere.id } : { kind: 'unit', id: unitHere.id };
  } else if (unitHere) selection = { kind: 'unit', id: unitHere.id };
  else if (holdHere) selection = { kind: 'hold', id: holdHere.id };
  else selection = { kind: 'tile', id: tile };
  render();
}

function nextUnit() {
  const v = view;
  if (!v?.board) return;
  const ready = v.board.units.filter((u) => u.owner === v.me && (u.moves ?? 0) > 0);
  if (!ready.length) return;
  const index = ready.findIndex((u) => selection?.kind === 'unit' && u.id === selection.id);
  const unit = ready[(index + 1) % ready.length]!;
  selection = { kind: 'unit', id: unit.id };
  const { x, y } = centre(v.board, unit.at);
  camera.x = x * R - camera.w / 2;
  camera.y = y * R - camera.h / 2;
  render();
}

function bindMap() {
  const svg = document.getElementById('map') as unknown as SVGSVGElement;
  let drag: { x: number; y: number; cx: number; cy: number; moved: boolean; id: number } | null = null;
  const toMap = (event: { clientX: number; clientY: number }) => {
    const rect = svg.getBoundingClientRect();
    return { x: camera.x + ((event.clientX - rect.left) / rect.width) * camera.w, y: camera.y + ((event.clientY - rect.top) / rect.height) * camera.h };
  };
  const tileAt = (event: Event) => {
    const el = (event.target as Element | null)?.closest('[data-t]');
    return el ? Number(el.getAttribute('data-t')) : null;
  };
  svg.addEventListener('pointerdown', (event) => {
    drag = { x: event.clientX, y: event.clientY, cx: camera.x, cy: camera.y, moved: false, id: event.pointerId };
  });
  svg.addEventListener('pointermove', (event) => {
    if (drag && drag.id === event.pointerId) {
      const rect = svg.getBoundingClientRect();
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 6) {
        drag.moved = true;
        svg.setPointerCapture(event.pointerId);
      }
      if (drag.moved) {
        camera.x = drag.cx - (dx / rect.width) * camera.w;
        camera.y = drag.cy - (dy / rect.height) * camera.h;
        applyCamera();
        return;
      }
    }
    const tile = tileAt(event);
    if (tile !== hoverTile) {
      hoverTile = tile;
      if (view?.board) {
        document.getElementById('map')!.innerHTML = drawMap(view);
        updateHover();
      }
    }
  });
  svg.addEventListener('pointerup', (event) => {
    const wasDrag = drag?.moved;
    drag = null;
    if (wasDrag) return;
    const tile = tileAt(event);
    if (tile !== null) clickTile(tile);
  });
  svg.addEventListener('pointerleave', () => {
    if (hoverTile !== null && !drag) {
      hoverTile = null;
      updateHover();
    }
  });
  svg.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const at = toMap(event);
      zoom(event.deltaY > 0 ? 1.12 : 1 / 1.12, at.x, at.y);
    },
    { passive: false }
  );
}

root.addEventListener('click', (event) => {
  const el = (event.target as Element).closest('button');
  if (!el || el.disabled) return;
  const v = view;
  const unit = v ? selectedUnit(v) : null;
  const hold = v ? selectedHold(v) : null;
  if (el.dataset.copy) {
    void navigator.clipboard?.writeText(el.dataset.copy).then(() => {
      el.textContent = 'Copied';
      setTimeout(() => (el.textContent = 'Copy'), 1500);
    });
  } else if (el.dataset.zoom === 'in') zoom(1 / 1.25);
  else if (el.dataset.zoom === 'out') zoom(1.25);
  else if (el.dataset.zoom === 'home') {
    centreView();
    applyCamera();
  } else if (el.dataset.do === 'end') void act({ type: 'end' });
  else if (el.dataset.do === 'start') void act({ type: 'start' });
  else if (el.dataset.do === 'next') nextUnit();
  else if (el.dataset.do === 'found' && unit) void act({ type: 'found', unit: unit.id });
  else if (el.dataset.attack && unit) void act({ type: 'attack', unit: unit.id, target: Number(el.dataset.attack) });
  else if (el.dataset.build && hold) void act({ type: 'build', hold: hold.id, item: el.dataset.build as BuildKind });
});

document.addEventListener('keydown', (event) => {
  if ((event.target as Element).closest('input, select, textarea')) return;
  if (event.key === 'Escape') {
    selection = null;
    render();
  } else if (event.key === 'n' && view && myTurn(view)) nextUnit();
});

setInterval(() => {
  if (!view) return;
  for (const el of document.querySelectorAll('[data-countdown]')) el.textContent = countdown(view);
}, 1000);

window.addEventListener('resize', () => {
  const svg = document.getElementById('map');
  if (!svg) return;
  const rect = svg.getBoundingClientRect();
  if (rect.width > 0) camera.h = camera.w * (rect.height / rect.width);
  applyCamera();
});

void connect();
