// The live side of a game: the open sockets of its players, held in this copy's memory.
//
// Sticky URLs (sticky.ts) send every socket of a game to the same copy. Actions arrive over HTTP
// on any copy and are saved first (games.ts); the copy that saved one tells the copy holding the
// sockets (`changedElsewhere`), which sends every player their own view of the result.

import { WebSocket, type RawData } from 'ws';
import { config } from './config.js';
import { loadGame, seatByToken, type GameRow } from './db.js';
import { expireIfOverdue, onChange } from './games.js';
import type { ServerMessage } from './game/view-types.js';
import { nudgeRemote } from './sticky.js';
import { viewFor } from './view.js';

interface Room {
  id: string;
  version: number;
  sockets: Map<WebSocket, number>;
}

type ClientMessage = { type: 'hello'; token: string } | { type: 'sync'; version: number };

const HELLO_TIMEOUT_MS = 10_000;
/** The platform closes a socket after 15 idle minutes; a ping every 30 seconds keeps it open and finds dead peers. */
const PING_INTERVAL_MS = 30_000;

const rooms = new Map<string, Room>();

function send(socket: WebSocket, message: ServerMessage) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function broadcast(room: Room, game: GameRow) {
  if (game.version < room.version) return;
  room.version = game.version;
  for (const [socket, seat] of room.sockets) send(socket, { type: 'state', view: viewFor(game, seat) });
}

// Every change saved on this copy goes straight to the sockets it holds for that game.
onChange((game) => {
  const room = rooms.get(game.id);
  if (room) broadcast(room, game);
});

/** Reloads a game and pushes it to its sockets here if it changed. The refresh route and `sync` call it. */
export async function refresh(gameId: string) {
  const room = rooms.get(gameId);
  if (!room) return;
  const game = await loadGame(gameId);
  if (game) broadcast(room, game);
}

/** Tells the copy holding a game's sockets that it changed: a request on any copy calls this after saving. */
export async function changedElsewhere(gameId: string) {
  if (config.onPlatform) await nudgeRemote(gameId);
  else await refresh(gameId);
}

function parse(data: RawData): ClientMessage | null {
  try {
    const message: unknown = JSON.parse(data.toString());
    return typeof message === 'object' && message !== null && 'type' in message ? (message as ClientMessage) : null;
  } catch {
    return null;
  }
}

/** Takes over a socket that connected to /g/<id>/ws. */
export function attach(socket: WebSocket, gameId: string) {
  let room: Room | null = null;
  let seat: number | null = null;

  const helloTimer = setTimeout(() => socket.close(4000, 'No hello'), HELLO_TIMEOUT_MS);
  trackLiveness(socket);
  socket.on('error', () => socket.terminate());

  socket.on('message', async (data) => {
    const message = parse(data);
    if (!message) return send(socket, { type: 'error', message: 'That message was not understood.' });

    if (message.type === 'hello') {
      if (seat !== null) return;
      // The seat token is the player's secret link; it decides who this socket plays for.
      const found = typeof message.token === 'string' ? await seatByToken(message.token).catch(() => null) : null;
      if (!found || found.gameId !== gameId) return socket.close(4001, 'This seat link is not valid');
      clearTimeout(helloTimer);
      const game = await loadGame(gameId).catch(() => null);
      if (!game) return socket.close(4004, 'No such game');
      if (socket.readyState !== WebSocket.OPEN) return;
      seat = found.seat;
      room = rooms.get(gameId) ?? { id: gameId, version: 0, sockets: new Map() };
      rooms.set(gameId, room);
      room.sockets.set(socket, seat);
      room.version = Math.max(room.version, game.version);
      send(socket, { type: 'state', view: viewFor(game, seat) });
      await expireIfOverdue(game).catch((error: unknown) => console.error(`Could not check game ${gameId}:`, error));
      return;
    }

    if (!room || seat === null) return send(socket, { type: 'error', message: 'Say hello first.' });
    const r = room;
    const s = seat;

    if (message.type === 'sync') {
      // Each browser checks in every 20 seconds. That catches changes this copy missed (a deploy
      // in the middle of a game, a refresh that did not arrive) and ends a turn long overdue.
      const game = await loadGame(gameId).catch(() => null);
      if (!game) return;
      if (game.version > r.version) broadcast(r, game);
      else if (message.version !== game.version) send(socket, { type: 'state', view: viewFor(game, s) });
      await expireIfOverdue(game).catch((error: unknown) => console.error(`Could not check game ${gameId}:`, error));
    }
  });

  socket.on('close', () => {
    clearTimeout(helloTimer);
    if (!room) return;
    room.sockets.delete(socket);
    if (room.sockets.size === 0) rooms.delete(room.id);
  });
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
