// The live side of a room: where every piece lies, who holds what, and every open socket, all in
// this copy's memory.
//
// Sticky URLs (sticky.ts) send every player of a room to the same copy, so this copy sees every
// move and decides alone whether two pieces fit. The state is written to the database at most
// two seconds after it changes, and straight away when the last player leaves or the puzzle is
// finished, so a copy that stops loses at most the last two seconds: the next connection loads
// the room again from the database.

import { WebSocket, type RawData } from 'ws';
import { MAX_NAME_LENGTH, MAX_PLAYERS_PER_ROOM } from './config.js';
import { getRoom, saveState, type PuzzleState, type StoredPlayer } from './db.js';
import { clampOffset, layoutOf, neighbours, snapDistance, type Group, type Layout } from './puzzle.js';

interface Hold {
  socket: WebSocket;
  player: string;
  at: number;
}

interface LiveRoom {
  code: string;
  picture: string;
  aspect: number;
  cols: number;
  rows: number;
  seed: number;
  layout: Layout;
  groups: Map<number, Group>;
  /** The pieces in each group, kept next to `pieceGroup` so a drop does not scan the whole puzzle. */
  members: Map<number, number[]>;
  pieceGroup: number[];
  players: Map<string, StoredPlayer>;
  startedAt: string | null;
  finishedAt: string | null;
  holds: Map<number, Hold>;
  sockets: Map<WebSocket, string>;
  /** Moves and cursors since the last tick, sent to everyone together. */
  pendingMoves: Map<number, [number, number]>;
  pendingCursors: Map<string, [number, number]>;
  tickScheduled: boolean;
  dirty: boolean;
  saveTimer: NodeJS.Timeout | null;
  saving: Promise<void>;
  unloadTimer: NodeJS.Timeout | null;
}

type ClientMessage =
  | { t: 'hello'; player: string; name: string }
  | { t: 'grab'; g: number }
  | { t: 'move'; g: number; x: number; y: number }
  | { t: 'drop'; g: number; x: number; y: number }
  | { t: 'cursor'; x: number; y: number };

const HELLO_TIMEOUT_MS = 10_000;
/** Moves and cursors go out at most this often, however fast they arrive. */
const TICK_MS = 50;
const SAVE_DELAY_MS = 2_000;
/** A room nobody is connected to is written out and dropped from memory after this long. */
const UNLOAD_MS = 60_000;
/** A hold whose player has not moved for this long can be taken by someone else. */
const HOLD_TIMEOUT_MS = 20_000;
/** The platform closes a socket after 15 idle minutes; a ping every 30 seconds keeps it open and finds dead peers. */
const PING_INTERVAL_MS = 30_000;
/** Each socket may send this many messages per second on average, in bursts of up to MESSAGE_BURST. */
const MESSAGES_PER_SECOND = 60;
const MESSAGE_BURST = 120;
/** Players remembered per room, for the scores at the end. */
const MAX_STORED_PLAYERS = 100;
const PLAYER_ID =/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COLORS = ['#e0592a', '#2f7fc1', '#8e44ad', '#2a9d62', '#d1345b', '#c58a00', '#0f8b8d', '#6a4c93', '#b5532a', '#3d5a80', '#9c2c77', '#4b7f1f', '#c0392b', '#1d6fa5', '#7d5a50', '#5b6770'];

const rooms = new Map<string, Promise<LiveRoom | null>>();

function loadRoom(code: string): Promise<LiveRoom | null> {
  let room = rooms.get(code);
  if (!room) {
    room = (async () => {
      const stored = await getRoom(code);
      if (!stored) return null;
      const groups = new Map<number, Group>(stored.state.groups.map(([id, x, y, locked]) => [id, { x, y, locked: locked === 1 }]));
      const members = new Map<number, number[]>();
      stored.state.pieceGroup.forEach((group, piece) => {
        const list = members.get(group);
        if (list) list.push(piece);
        else members.set(group, [piece]);
      });
      return {
        code,
        picture: stored.picture,
        aspect: stored.aspect,
        cols: stored.cols,
        rows: stored.rows,
        seed: stored.seed,
        layout: layoutOf(stored),
        groups,
        members,
        pieceGroup: stored.state.pieceGroup,
        players: new Map(stored.state.players.map((player) => [player.id, player])),
        startedAt: stored.startedAt,
        finishedAt: stored.finishedAt,
        holds: new Map(),
        sockets: new Map(),
        pendingMoves: new Map(),
        pendingCursors: new Map(),
        tickScheduled: false,
        dirty: false,
        saveTimer: null,
        saving: Promise.resolve(),
        unloadTimer: null,
      } satisfies LiveRoom;
    })();
    rooms.set(code, room);
    // A failed load or an unknown code is looked up again by the next connection.
    room.then(
      (loaded) => {
        if (!loaded) rooms.delete(code);
      },
      () => rooms.delete(code)
    );
  }
  return room;
}

function stateOf(room: LiveRoom): PuzzleState {
  return {
    groups: [...room.groups].map(([id, group]) => [id, round(group.x), round(group.y), group.locked ? 1 : 0]),
    pieceGroup: room.pieceGroup,
    players: [...room.players.values()],
  };
}

const round = (value: number) => Math.round(value * 10) / 10;

/** Writes the room now. Saves of one room run one after another, so an older state never lands last. */
function save(room: LiveRoom): Promise<void> {
  if (room.saveTimer) clearTimeout(room.saveTimer);
  room.saveTimer = null;
  if (!room.dirty) return room.saving;
  room.dirty = false;
  const state = stateOf(room);
  const run = room.saving.then(() => saveState(room.code, state, room.startedAt, room.finishedAt));
  room.saving = run.catch((error: unknown) => {
    console.error(`Could not save room ${room.code}, retrying:`, error);
    markDirty(room);
  });
  return room.saving;
}

function markDirty(room: LiveRoom) {
  room.dirty = true;
  room.saveTimer ??= setTimeout(() => void save(room), SAVE_DELAY_MS);
}

function send(socket: WebSocket, message: object) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function broadcast(room: LiveRoom, message: object) {
  const payload = JSON.stringify(message);
  for (const socket of room.sockets.keys()) {
    if (socket.readyState === WebSocket.OPEN) socket.send(payload);
  }
}

function playerList(room: LiveRoom) {
  const online = new Set(room.sockets.values());
  return [...room.players.values()].map((player) => ({ ...player, online: online.has(player.id) }));
}

function scheduleTick(room: LiveRoom) {
  if (room.tickScheduled) return;
  room.tickScheduled = true;
  setTimeout(() => {
    room.tickScheduled = false;
    if (room.pendingMoves.size === 0 && room.pendingCursors.size === 0) return;
    const moves = [...room.pendingMoves].map(([id, [x, y]]) => [id, round(x), round(y)]);
    const cursors = [...room.pendingCursors].map(([id, [x, y]]) => [id, round(x), round(y)]);
    room.pendingMoves.clear();
    room.pendingCursors.clear();
    broadcast(room, { t: 'tick', moves, cursors });
  }, TICK_MS);
}

/** Who holds a group right now, ignoring holds whose player went quiet. */
function holderOf(room: LiveRoom, group: number): Hold | null {
  const hold = room.holds.get(group);
  if (!hold) return null;
  if (Date.now() - hold.at > HOLD_TIMEOUT_MS || hold.socket.readyState !== WebSocket.OPEN) {
    room.holds.delete(group);
    return null;
  }
  return hold;
}

/** Moves every piece of one group into another and forgets the first group. */
function merge(room: LiveRoom, from: number, into: number) {
  const target = room.members.get(into)!;
  for (const piece of room.members.get(from)!) {
    room.pieceGroup[piece] = into;
    target.push(piece);
  }
  room.members.delete(from);
  room.groups.delete(from);
}

/**
 * Settles a group that was just put down: joins it to every neighbouring group whose offset is
 * within snapping distance, then into the frame if it lies close enough to its place. Returns
 * the id the group ends up with, the groups it was merged away from, and how many fits that was.
 */
function settle(room: LiveRoom, dropped: number): { id: number; absorbed: number[]; fits: number } {
  const tolerance = snapDistance(room.layout);
  const absorbed: number[] = [];
  let id = dropped;
  let fits = 0;

  const joinInto = (target: number) => {
    merge(room, id, target);
    absorbed.push(id);
    id = target;
  };

  for (let changed = true; changed; ) {
    changed = false;
    const group = room.groups.get(id)!;
    search: for (const piece of room.members.get(id)!) {
      for (const neighbour of neighbours(piece, room.cols, room.rows)) {
        const other = room.pieceGroup[neighbour]!;
        if (other === id || holderOf(room, other)) continue;
        const target = room.groups.get(other)!;
        if (Math.abs(target.x - group.x) > tolerance || Math.abs(target.y - group.y) > tolerance) continue;
        // The group joins the one it touched and takes its exact offset, so the seam closes.
        joinInto(other);
        fits++;
        changed = true;
        break search;
      }
    }
  }

  const group = room.groups.get(id)!;
  if (!group.locked && Math.abs(group.x) <= tolerance && Math.abs(group.y) <= tolerance) {
    fits++;
    // Everything in the frame is one group, even pieces that do not touch yet: they all sit at
    // offset (0, 0), and the puzzle is done when a single group is left.
    const frame = [...room.groups].find(([other, candidate]) => other !== id && candidate.locked)?.[0];
    if (frame === undefined) Object.assign(group, { x: 0, y: 0, locked: true });
    else joinInto(frame);
  }
  return { id, absorbed, fits };
}

function finish(room: LiveRoom) {
  const [id, group] = [...room.groups][0]!;
  group.x = 0;
  group.y = 0;
  group.locked = true;
  room.finishedAt = new Date().toISOString();
  room.holds.clear();
  markDirty(room);
  void save(room);
  broadcast(room, { t: 'finished', id, startedAt: room.startedAt, finishedAt: room.finishedAt, players: playerList(room) });
}

function cleanName(value: unknown): string {
  const name = typeof value === 'string' ? value.replace(/[\p{C}]/gu, '').replace(/\s+/g, ' ').trim() : '';
  return [...name].slice(0, MAX_NAME_LENGTH).join('') || 'Player';
}

function pickColor(room: LiveRoom): string {
  const taken = new Set([...room.players.values()].map((player) => player.color));
  return COLORS.find((color) => !taken.has(color)) ?? COLORS[room.players.size % COLORS.length]!;
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function parse(data: RawData): ClientMessage | null {
  try {
    const message: unknown = JSON.parse(data.toString());
    return typeof message === 'object' && message !== null && 't' in message ? (message as ClientMessage) : null;
  } catch {
    return null;
  }
}

/** Takes over a socket that connected to /r/<code>/ws. */
export function attach(socket: WebSocket, code: string) {
  let room: LiveRoom | null = null;
  let player: string | null = null;
  let tokens = MESSAGE_BURST;
  let refilledAt = Date.now();

  const helloTimer = setTimeout(() => socket.close(4000, 'No hello'), HELLO_TIMEOUT_MS);
  trackLiveness(socket);
  // A broken connection or an oversized frame ends here; 'close' follows and cleans up.
  socket.on('error', () => socket.terminate());

  socket.on('message', async (data) => {
    const now = Date.now();
    tokens = Math.min(MESSAGE_BURST, tokens + ((now - refilledAt) / 1000) * MESSAGES_PER_SECOND);
    refilledAt = now;
    if (tokens < 1) return;
    tokens -= 1;

    const message = parse(data);
    if (!message) return send(socket, { t: 'error', message: 'That message was not understood.' });

    if (message.t === 'hello') {
      if (player) return;
      if (typeof message.player !== 'string' || !PLAYER_ID.test(message.player)) return socket.close(4001, 'Reload the page to join');
      clearTimeout(helloTimer);
      player = message.player;
      try {
        room = await loadRoom(code);
      } catch (error) {
        console.error(`Could not load room ${code}:`, error);
        return socket.close(1011, 'Could not load the puzzle');
      }
      if (!room) return socket.close(4004, 'No such puzzle');
      if (socket.readyState !== WebSocket.OPEN) return;

      const online = new Set(room.sockets.values());
      if (!online.has(player) && online.size >= MAX_PLAYERS_PER_ROOM) return socket.close(4003, 'This puzzle is full');

      if (room.unloadTimer) clearTimeout(room.unloadTimer);
      room.unloadTimer = null;
      const name = cleanName(message.name);
      const known = room.players.get(player);
      if (known) known.name = name;
      else {
        // The saved list keeps everyone who fitted a piece; people who only looked make way.
        if (room.players.size >= MAX_STORED_PLAYERS) {
          const idle = [...room.players.values()].find((other) => other.fitted === 0 && !online.has(other.id));
          if (idle) room.players.delete(idle.id);
        }
        room.players.set(player, { id: player, name, color: pickColor(room), fitted: 0 });
      }
      markDirty(room);
      room.sockets.set(socket, player);

      send(socket, {
        t: 'state',
        you: player,
        picture: room.picture,
        aspect: room.aspect,
        cols: room.cols,
        rows: room.rows,
        seed: room.seed,
        groups: [...room.groups].map(([id, group]) => [id, round(group.x), round(group.y), group.locked ? 1 : 0, holderOf(room!, id)?.player ?? null]),
        pieceGroup: room.pieceGroup,
        players: playerList(room),
        startedAt: room.startedAt,
        finishedAt: room.finishedAt,
      });
      broadcast(room, { t: 'players', players: playerList(room) });
      return;
    }

    if (!room || !player) return send(socket, { t: 'error', message: 'Say hello first.' });

    if (message.t === 'cursor') {
      if (!isNumber(message.x) || !isNumber(message.y)) return;
      const { table } = room.layout;
      room.pendingCursors.set(player, [Math.min(table.right, Math.max(table.left, message.x)), Math.min(table.bottom, Math.max(table.top, message.y))]);
      scheduleTick(room);
      return;
    }

    if (room.finishedAt) return;

    if (message.t === 'grab') {
      const group = room.groups.get(message.g);
      if (!group) return send(socket, { t: 'deny', g: message.g, x: 0, y: 0 });
      const holder = holderOf(room, message.g);
      if (group.locked || (holder && holder.socket !== socket)) {
        return send(socket, { t: 'deny', g: message.g, x: round(group.x), y: round(group.y) });
      }
      // One socket holds one group at a time.
      for (const [held, hold] of room.holds) if (hold.socket === socket && held !== message.g) room.holds.delete(held);
      room.holds.set(message.g, { socket, player, at: Date.now() });
      room.startedAt ??= new Date().toISOString();
      broadcast(room, { t: 'grab', g: message.g, p: player });
      return;
    }

    if (message.t === 'move' || message.t === 'drop') {
      const group = room.groups.get(message.g);
      const hold = room.holds.get(message.g);
      if (!group || !isNumber(message.x) || !isNumber(message.y)) return;
      if (!hold || hold.socket !== socket || group.locked) {
        // Someone else took it, or it was joined to a group meanwhile: put this player's copy back.
        if (message.t === 'drop') send(socket, { t: 'deny', g: message.g, x: round(group.x), y: round(group.y) });
        return;
      }
      const { x, y } = clampOffset(room.layout, room.members.get(message.g)!, message.x, message.y);
      group.x = x;
      group.y = y;
      hold.at = Date.now();
      markDirty(room);

      if (message.t === 'move') {
        room.pendingMoves.set(message.g, [x, y]);
        scheduleTick(room);
        return;
      }

      room.holds.delete(message.g);
      room.pendingMoves.delete(message.g);
      const { id, absorbed, fits } = settle(room, message.g);
      const settled = room.groups.get(id)!;
      const scorer = room.players.get(player);
      if (scorer) scorer.fitted += fits;
      broadcast(room, { t: 'drop', g: message.g, id, x: round(settled.x), y: round(settled.y), locked: settled.locked, absorbed, by: player, fits });
      if (fits > 0) broadcast(room, { t: 'players', players: playerList(room) });
      if (room.groups.size === 1) finish(room);
    }
  });

  socket.on('close', () => {
    clearTimeout(helloTimer);
    if (!room) return;
    room.sockets.delete(socket);
    for (const [group, hold] of room.holds) if (hold.socket === socket) room.holds.delete(group);
    broadcast(room, { t: 'players', players: playerList(room) });
    if (room.sockets.size > 0) return;
    // The last player left: write everything now, and let the room go if nobody comes back.
    const empty = room;
    void save(empty);
    empty.unloadTimer = setTimeout(() => {
      if (empty.sockets.size > 0) return;
      void save(empty).then(() => {
        if (empty.sockets.size === 0) rooms.delete(empty.code);
      });
    }, UNLOAD_MS);
  });
}

/** Writes every room with unsaved changes. The server calls it when the platform stops this copy. */
export async function saveAll(): Promise<void> {
  const loaded = await Promise.all([...rooms.values()].map((room) => room.catch(() => null)));
  await Promise.all(loaded.map((room) => (room ? save(room) : null)));
}

const alive = new WeakSet<WebSocket>();
const sockets = new Set<WebSocket>();
let pingTimer: NodeJS.Timeout | null = null;

function trackLiveness(socket: WebSocket) {
  alive.add(socket);
  sockets.add(socket);
  socket.on('pong', () => alive.add(socket));
  socket.on('close', () => {
    sockets.delete(socket);
    if (sockets.size === 0 && pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  });
  pingTimer ??= setInterval(() => {
    for (const peer of sockets) {
      if (!alive.has(peer)) {
        peer.terminate();
        continue;
      }
      alive.delete(peer);
      peer.ping();
    }
  }, PING_INTERVAL_MS);
}
