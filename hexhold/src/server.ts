// The whole app is one Express server with a WebSocket endpoint, deployed as one Function.
//
//   GET  /                      start a game
//   POST /games                 create a game; the host lands on their seat link
//   GET  /j/:invite             the invite: pick a name and a banner
//   POST /j/:invite             take a seat; redirects to the new seat link
//   GET  /play/:token           the game screen for one seat (the token is the seat's secret)
//   GET  /play/:token/state     that seat's view of the game, as JSON
//   POST /play/:token/act       plays one action for that seat and answers with the new view
//   GET  /play/:token/socket    the sticky WebSocket URL for that seat's game (sticky.ts)
//   WS   /g/:id/ws              every player's socket of one game, for live updates (rooms.ts)
//   POST /g/:id/refresh         tells the copy holding a game's sockets to reload it
//   POST /queues/turns          the push consumer for turn deadlines and the nightly cleanup (games.ts)

import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type ErrorRequestHandler, type NextFunction, type Request, type Response } from 'express';
import { WebSocketServer } from 'ws';
import { config, GAME_ID_PATTERN, INVITE_PATTERN, MAX_NAME_LENGTH, ROUND_LIMITS, TOKEN_PATTERN, TURN_TIMERS } from './config.js';
import { createGame, gameByInvite, joinGame, loadGame, seatByToken } from './db.js';
import { expireIfOverdue, handleTurnDelivery, parseAction, play, start } from './games.js';
import { isBanner, MAX_PLAYERS, MIN_PLAYERS, RuleError } from './game/rules.js';
import { homePage, joinPage, messagePage, playPage } from './pages.js';
import { attach, changedElsewhere, refresh } from './rooms.js';
import { socketUrl } from './sticky.js';
import { viewFor } from './view.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = express();
// Requests reach the Function through the platform's proxy; trust it for the protocol and host.
app.set('trust proxy', true);
app.disable('x-powered-by');

app.use((_req, res, next) => {
  // Seat links carry their secret in the path, so no page hands its address to another site.
  res.set('referrer-policy', 'same-origin');
  next();
});

/**
 * Every app on *.gigadrive.app counts as the same site as this one, so forms are accepted only
 * from this app's own pages. Requests without these headers (the queue, server-to-server calls)
 * carry no browser state and pass.
 */
function sameOrigin(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const site = req.get('sec-fetch-site');
  const origin = req.get('origin');
  if ((site && site !== 'same-origin') || (origin && origin !== `${req.protocol}://${req.host}`)) {
    return res.status(403).send(messagePage('Not allowed', 'This form has to be sent from Hexhold itself.'));
  }
  next();
}

// The queue consumer verifies the delivery's signature over the exact bytes, so it reads the raw body.
app.post('/queues/turns', express.raw({ type: () => true, limit: '64kb' }), async (req, res) => {
  if (!handleTurnDelivery) return res.status(404).send('There is no queue outside a deployment.');
  const request = new Request(`${req.protocol}://${req.host}${req.originalUrl}`, {
    method: 'POST',
    headers: Object.entries(req.headers).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, Array.isArray(value) ? value.join(', ') : value] as [string, string]]
    ),
    body: Buffer.isBuffer(req.body) ? new Uint8Array(req.body) : new Uint8Array(),
  });
  const response = await handleTurnDelivery(request);
  res.status(response.status);
  response.headers.forEach((value, name) => res.setHeader(name, value));
  res.send(Buffer.from(await response.arrayBuffer()));
});

app.use(sameOrigin);
app.use(express.urlencoded({ extended: false, limit: '8kb' }));
app.use('/static', express.static(path.join(root, 'public'), { maxAge: '1h' }));
app.use('/assets', express.static(path.join(root, 'dist', 'web'), { maxAge: '5m' }));

const cleanName = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

function nameProblem(name: string) {
  if (!name) return 'Write the name the others will see.';
  if (name.length > MAX_NAME_LENGTH) return `Keep your name to ${MAX_NAME_LENGTH} characters.`;
  return null;
}

app.get('/', (_req, res) => {
  res.send(homePage());
});

app.post('/games', async (req, res) => {
  const name = cleanName(req.body?.name);
  const banner = req.body?.banner;
  const timer = Number(req.body?.timer);
  const rounds = Number(req.body?.rounds);
  const form = { name, banner: String(banner ?? ''), timer, rounds };
  const error =
    nameProblem(name) ??
    (!isBanner(banner) ? 'Pick a banner.' : null) ??
    (!TURN_TIMERS.some((t) => t.seconds === timer) ? 'Pick a time per turn.' : null) ??
    (!(ROUND_LIMITS as readonly number[]).includes(rounds) ? 'Pick a length.' : null);
  if (error || !isBanner(banner)) return res.status(400).send(homePage({ ...form, error: error ?? 'Pick a banner.' }));
  const { token } = await createGame({ turnSeconds: timer, roundLimit: rounds, name, banner });
  res.redirect(303, `/play/${token}`);
});

app.get('/j/:invite', async (req, res) => {
  const invite = String(req.params.invite).toLowerCase();
  const game = INVITE_PATTERN.test(invite) ? await gameByInvite(invite) : null;
  if (!game) return res.status(404).send(messagePage('No such game', 'This invite link does not lead to a game. Check that you copied all of it.'));
  res.set('cache-control', 'no-store').send(joinPage(game));
});

app.post('/j/:invite', async (req, res) => {
  const invite = String(req.params.invite).toLowerCase();
  const game = INVITE_PATTERN.test(invite) ? await gameByInvite(invite) : null;
  if (!game) return res.status(404).send(messagePage('No such game', 'This invite link does not lead to a game.'));
  const name = cleanName(req.body?.name);
  const banner = req.body?.banner;
  const form = { name, banner: String(banner ?? '') };
  const error = nameProblem(name) ?? (!isBanner(banner) ? 'Pick a banner.' : null);
  if (error || !isBanner(banner)) return res.status(400).send(joinPage(game, { ...form, error: error ?? 'Pick a banner.' }));
  const joined = await joinGame(invite, name, banner, MAX_PLAYERS);
  if (!joined.ok) {
    const fresh = (await gameByInvite(invite)) ?? game;
    return res.status(409).send(joinPage(fresh, { ...form, error: joined.reason }));
  }
  // The lobby updates for everyone already in the game.
  await changedElsewhere(joined.gameId);
  res.redirect(303, `/play/${joined.token}`);
});

/** Loads the seat named by a token in the path, or answers 404. */
async function seatFromPath(req: Request) {
  const token = String(req.params.token);
  if (!TOKEN_PATTERN.test(token)) return null;
  const seat = await seatByToken(token);
  return seat ? { ...seat, token } : null;
}

app.get('/play/:token', async (req, res) => {
  const seat = await seatFromPath(req);
  if (!seat) return res.status(404).send(messagePage('No such seat', 'This link does not open a seat in any game. Check that you copied all of it.'));
  const game = await loadGame(seat.gameId);
  if (game) await expireIfOverdue(game);
  res.set({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex' }).send(playPage(seat.token));
});

app.get('/play/:token/state', async (req, res) => {
  const seat = await seatFromPath(req);
  if (!seat) return res.status(404).json({ error: 'No such seat' });
  let game = await loadGame(seat.gameId);
  if (!game) return res.status(404).json({ error: 'No such game' });
  // A page that cannot hold a socket checks here every few seconds, which also ends a turn long overdue.
  if (game.status === 'active' && Number(req.query.since) === game.version) {
    await expireIfOverdue(game);
    game = (await loadGame(seat.gameId)) ?? game;
  }
  res.set('cache-control', 'no-store').json({ view: viewFor(game, seat.seat) });
});

app.post('/play/:token/act', express.json({ limit: '2kb' }), async (req, res) => {
  const seat = await seatFromPath(req);
  if (!seat) return res.status(404).json({ error: 'This seat link does not open a game.' });
  // Only JSON is read, so a plain form on another site cannot post an action.
  if (!req.is('application/json')) return res.status(415).json({ error: 'Send the action as JSON.' });
  const action = parseAction(req.body?.action);
  if (!action) return res.status(400).json({ error: 'That action was not understood.' });
  try {
    const game = action.type === 'start' ? await start(seat.gameId, seat.seat, MIN_PLAYERS) : await play(seat.gameId, seat.seat, action);
    // Every other player's socket hears about it from the copy that holds them.
    await changedElsewhere(seat.gameId);
    const fresh = game ?? (await loadGame(seat.gameId));
    res.set('cache-control', 'no-store').json({ view: fresh ? viewFor(fresh, seat.seat) : null });
  } catch (error) {
    if (error instanceof RuleError) return res.status(409).json({ error: error.message });
    throw error;
  }
});

app.get('/play/:token/socket', async (req, res) => {
  const seat = await seatFromPath(req);
  if (!seat) return res.status(404).json({ error: 'No such seat' });
  res.set('cache-control', 'no-store').json({ url: await socketUrl(seat.gameId) });
});

app.post('/g/:id/refresh', async (req, res) => {
  const id = String(req.params.id);
  if (!GAME_ID_PATTERN.test(id)) return res.status(404).end();
  // Reloading a game and sending each socket its own view reveals nothing, so this needs no secret.
  await refresh(id);
  res.status(204).end();
});

app.use((_req, res) => {
  res.status(404).send(messagePage('Not found', 'There is nothing at this address.'));
});

const onError: ErrorRequestHandler = (error, _req, res, _next) => {
  console.error(error);
  if (res.headersSent) return;
  res.status(500).send(messagePage('Something went wrong', 'The request failed. Try again in a moment.'));
};
app.use(onError);

const server = http.createServer(app);
const sockets = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 });

server.on('upgrade', (req, socket, head) => {
  // A client can reset the connection before the handshake is answered; without a listener
  // that error would end the process.
  socket.on('error', () => socket.destroy());
  const url = new URL(req.url ?? '/', 'http://localhost');
  const id = /^\/g\/([a-z0-9]+)\/ws$/.exec(url.pathname)?.[1];
  if (!id || !GAME_ID_PATTERN.test(id)) {
    socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    return;
  }
  // No cookie travels with the socket: the first message must carry the seat's token (rooms.ts),
  // so another site that opens a socket here learns nothing and can play for no one.
  sockets.handleUpgrade(req, socket, head, (ws) => attach(ws, id));
});

// On Gigadrive Network the platform captures this server and ignores the port.
const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => {
  console.log(`Hexhold listening on http://localhost:${port}${config.onPlatform ? '' : ' (local mode: no sticky URLs, deadlines on a timer)'}`);
});
