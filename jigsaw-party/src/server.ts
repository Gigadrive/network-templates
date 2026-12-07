// The whole app is one Express server with a WebSocket endpoint, deployed as one Function.
//
//   GET  /                 pick a picture and a piece count
//   POST /rooms            create a room from a built-in picture (JSON)
//   POST /rooms/photo      create a room from a photo (the image itself is the body)
//   GET  /r/:code          the table: everyone with the link plays here
//   GET  /r/:code/photo    the room's photo, through a signed URL (storage.ts)
//   GET  /r/:code/socket   the sticky WebSocket URL for the room (sticky.ts)
//   WS   /r/:code/ws       players connect here (rooms.ts)

import http from 'node:http';
import { randomInt } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type ErrorRequestHandler, type NextFunction, type Request, type Response } from 'express';
import { WebSocketServer } from 'ws';
import {
  BUILT_IN_ASPECT,
  BUILT_IN_PICTURES,
  CODE_PATTERN,
  config,
  MAX_ASPECT,
  MAX_PHOTO_BYTES,
  MIN_ASPECT,
  PIECE_COUNTS,
} from './config.js';
import { createRoom, deleteRoom, getRoom, reserveCode, roomLimitReached, staleRooms, visitorId } from './db.js';
import { gamePage, homePage, messagePage } from './pages.js';
import { gridFor, layoutOf, scatter } from './puzzle.js';
import { attach, saveAll } from './rooms.js';
import { socketUrl } from './sticky.js';
import { deletePhoto, localPhoto, photoUrl, savePhoto, sniffImage } from './storage.js';

const app = express();
// Requests reach the Function through the platform's proxy, which sets the visitor's address
// as the only value of X-Forwarded-For; trust it for that, the protocol and the host.
app.set('trust proxy', true);
app.disable('x-powered-by');
app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public'), { maxAge: '1h' }));

/**
 * Refuses a POST that a browser sent from another origin, including another app on
 * *.gigadrive.app, so no other page can make rooms in a visitor's name.
 */
function sameOrigin(req: Request, res: Response, next: NextFunction) {
  const site = req.get('sec-fetch-site');
  const origin = req.get('origin');
  let ownOrigin = true;
  try {
    if (origin !== undefined) ownOrigin = new URL(origin).host === req.host;
  } catch {
    ownOrigin = false;
  }
  if ((site !== undefined && site !== 'same-origin') || !ownOrigin) {
    res.status(403).json({ error: 'This request came from another site and was refused.' });
    return;
  }
  next();
}

/** Builds the starting table for a picture and writes the room. */
async function newRoom(req: Request, res: Response, picture: string, aspect: number, pieces: number, photo?: { bytes: Buffer; type: NonNullable<ReturnType<typeof sniffImage>> }) {
  const creator = await visitorId(req.ip ?? 'unknown');
  const limited = await roomLimitReached(creator);
  if (limited) return res.status(429).json({ error: limited });

  const grid = gridFor(pieces, aspect);
  const { groups, pieceGroup } = scatter(layoutOf(grid));
  const code = await reserveCode();
  const photoKey = photo ? await savePhoto(code, photo.bytes, photo.type) : null;
  await createRoom(
    code,
    {
      picture,
      photoKey,
      ...grid,
      seed: randomInt(2 ** 31),
      state: { groups: [...groups].map(([id, group]) => [id, Math.round(group.x), Math.round(group.y), 0]), pieceGroup, players: [] },
    },
    creator
  );
  res.status(201).json({ code, url: `/r/${code}` });
  void sweep();
}

/** Deletes rooms nobody has touched for a month, a few at a time, whenever a room is made. */
async function sweep() {
  try {
    for (const room of await staleRooms()) {
      if (room.photoKey) await deletePhoto(room.photoKey);
      await deleteRoom(room.code);
    }
  } catch (error) {
    console.error('Could not delete old rooms:', error);
  }
}

const pieceCount = (value: unknown) => {
  const count = Number(value);
  return (PIECE_COUNTS as readonly number[]).includes(count) ? count : null;
};

app.get('/', (_req, res) => {
  res.send(homePage());
});

app.post('/rooms', sameOrigin, express.json({ limit: '1kb' }), async (req, res) => {
  if (!req.is('application/json')) return res.status(415).json({ error: 'Send the room as JSON.' });
  const pieces = pieceCount(req.body?.pieces);
  const picture = String(req.body?.picture ?? '');
  if (!pieces) return res.status(400).json({ error: `Choose ${PIECE_COUNTS.join(', ')} pieces.` });
  if (!(BUILT_IN_PICTURES as readonly string[]).includes(picture)) return res.status(400).json({ error: 'Choose one of the pictures.' });
  await newRoom(req, res, picture, BUILT_IN_ASPECT, pieces);
});

app.post(
  '/rooms/photo',
  sameOrigin,
  express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: MAX_PHOTO_BYTES }),
  async (req, res) => {
    const pieces = pieceCount(req.query.pieces);
    const aspect = Number(req.query.aspect);
    if (!pieces) return res.status(400).json({ error: `Choose ${PIECE_COUNTS.join(', ')} pieces.` });
    if (!(aspect >= MIN_ASPECT && aspect <= MAX_ASPECT)) return res.status(400).json({ error: 'The photo has to be at most twice as wide as it is tall, or the other way round.' });
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(415).json({ error: 'Send a JPEG, PNG or WebP photo.' });
    const type = sniffImage(req.body);
    if (!type) return res.status(415).json({ error: 'That file is not a JPEG, PNG or WebP photo.' });
    await newRoom(req, res, 'photo', aspect, pieces, { bytes: req.body, type });
  }
);

const codeOf = (req: Request) => {
  const code = String(req.params.code ?? '').toUpperCase();
  return CODE_PATTERN.test(code) ? code : null;
};

const noRoom = () => messagePage('No such puzzle', 'Check the link you were sent. Puzzles nobody opens for a month are deleted.');

app.get('/r/:code', async (req, res) => {
  const code = codeOf(req);
  if (code && code !== req.params.code) return res.redirect(`/r/${code}`);
  const room = code ? await getRoom(code) : null;
  if (!room) return res.status(404).send(noRoom());
  res.set('cache-control', 'no-store').send(gamePage(room.code));
});

app.get('/r/:code/photo', async (req, res) => {
  const code = codeOf(req);
  const room = code ? await getRoom(code) : null;
  if (!room?.photoKey) return res.status(404).send('No photo');
  res.set('cache-control', 'no-store');
  if (!config.onPlatform) {
    const bytes = await localPhoto(room.photoKey);
    if (!bytes) return res.status(404).send('No photo');
    return res.type(sniffImage(bytes) ?? 'application/octet-stream').send(bytes);
  }
  const url = await photoUrl(room.photoKey);
  if (!url) return res.status(404).send('No photo');
  res.redirect(302, url);
});

app.get('/r/:code/socket', async (req, res) => {
  const code = codeOf(req);
  // Minting a sticky URL is an API call, so only rooms that exist get one.
  if (!code || !(await getRoom(code))) return res.status(404).json({ error: 'No such puzzle' });
  res.set('cache-control', 'no-store').json({ url: await socketUrl(code) });
});

app.use((_req, res) => {
  res.status(404).send(messagePage('Not found', 'There is nothing at this address.'));
});

const onError: ErrorRequestHandler = (error: { status?: number; type?: string }, req, res, _next) => {
  if (res.headersSent) return;
  if (error.type === 'entity.too.large') return res.status(413).json({ error: `Photos can be up to ${MAX_PHOTO_BYTES / 1024 / 1024} MB.` });
  if (error.status && error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: 'That request was not understood.' });
  console.error(error);
  if (req.method === 'POST') return res.status(500).json({ error: 'Something went wrong. Try again in a moment.' });
  res.status(500).send(messagePage('Something went wrong', 'The request failed. Try again in a moment.'));
};
app.use(onError);

const server = http.createServer(app);
// The largest message is a move, under 100 bytes; anything far larger is not from the game.
const sockets = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 });

server.on('upgrade', (req, socket, head) => {
  // A client can reset the connection before the handshake is answered; without a listener
  // that error would end the process.
  socket.on('error', () => socket.destroy());
  const url = new URL(req.url ?? '/', 'http://localhost');
  const code = /^\/r\/([A-Z0-9]+)\/ws$/.exec(url.pathname)?.[1];
  if (!code || !CODE_PATTERN.test(code)) {
    socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    return;
  }
  sockets.handleUpgrade(req, socket, head, (ws) => attach(ws, code));
});

// When the platform retires this copy, write every room before the process ends.
process.once('SIGTERM', () => {
  void saveAll().finally(() => process.exit(0));
});

// On Gigadrive Network the platform captures this server and ignores the port.
const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => {
  console.log(`Jigsaw party listening on http://localhost:${port}${config.onPlatform ? '' : ' (local mode: sockets connect without a sticky URL)'}`);
});
