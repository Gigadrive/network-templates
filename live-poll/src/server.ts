// The whole app is one Express server with a WebSocket endpoint, deployed as one Function.
//
//   GET  /                   join form, or the presenter's dashboard once signed in
//   POST /polls              create a poll (presenter)
//   GET  /p/:code            the voting page people open on their phones
//   GET  /p/:code/screen     the big screen: live bars, join code and QR code
//   GET  /p/:code/socket     the sticky WebSocket URL for the poll (sticky.ts)
//   WS   /p/:code/ws         voters and screens connect here (rooms.ts)
//   GET  /p/:code/results    final results, read from the database

import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type ErrorRequestHandler, type Request } from 'express';
import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';
import {
  deviceId,
  voterToken,
  endSession,
  isPresenter,
  isSocketTicket,
  passwordMatches,
  presenterToken,
  requirePresenter,
  sameOrigin,
  socketTicket,
  startSession,
} from './auth.js';
import { CODE_PATTERN, config, MAX_OPTION_LENGTH, MAX_OPTIONS, MAX_QUESTION_LENGTH, MIN_OPTIONS } from './config.js';
import { createPoll, deletePoll, getPoll, listPolls, pollStatus } from './db.js';
import { dashboardPage, homePage, loginPage, messagePage, resultsPage, screenPage, votePage } from './pages.js';
import { attach } from './rooms.js';
import { socketUrl } from './sticky.js';

const app = express();
// Requests reach the Function through the platform's proxy; trust it for the protocol and host.
app.set('trust proxy', true);
app.disable('x-powered-by');
app.use(sameOrigin);
app.use(express.urlencoded({ extended: false, limit: '16kb' }));
app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public'), { maxAge: '1h' }));

/** Codes are shown in capitals; accept them typed in any case and with spaces. */
const normalizeCode = (value: unknown) => (typeof value === 'string' ? value.replace(/[\s-]/g, '').toUpperCase() : '');

/**
 * Only paths on this app are followed after sign-in. Browsers read `/\evil.example` as
 * `//evil.example`, so the value is resolved the way a browser would and must stay on this origin.
 */
function safeNext(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.includes('\\')) return '/';
  const base = 'https://app.invalid';
  try {
    const url = new URL(value, base);
    return url.origin === base ? `${url.pathname}${url.search}` : '/';
  } catch {
    return '/';
  }
}

const asList = (value: unknown): string[] => (Array.isArray(value) ? value : value === undefined ? [] : [value]).map((item) => String(item));

app.get('/', async (req, res) => {
  if (!isPresenter(req)) return res.send(homePage());
  res.send(dashboardPage(await listPolls()));
});

app.get('/join', (req, res) => {
  const code = normalizeCode(req.query.code);
  if (!CODE_PATTERN.test(code)) return res.status(400).send(homePage('That is not a poll code. Codes have six letters and digits.'));
  res.redirect(`/p/${code}`);
});

app.get('/login', (req, res) => {
  res.send(loginPage(safeNext(req.query.next), undefined, config.presenterPassword !== null));
});

app.post('/login', async (req, res) => {
  const next = safeNext(req.body?.next);
  if (!passwordMatches(String(req.body?.password ?? ''))) {
    // A pause on every wrong password makes guessing slow.
    await sleep(500);
    return res.status(401).send(loginPage(next, 'That password is not right.', config.presenterPassword !== null));
  }
  startSession(req, res);
  res.redirect(303, next);
});

app.post('/logout', (req, res) => {
  endSession(req, res);
  res.redirect(303, '/');
});

app.post('/polls', requirePresenter, async (req, res) => {
  const question = String(req.body?.question ?? '').trim();
  const options = asList(req.body?.options).map((option) => option.trim()).filter(Boolean);

  let error: string | null = null;
  if (!question) error = 'Write a question.';
  else if (question.length > MAX_QUESTION_LENGTH) error = `Keep the question under ${MAX_QUESTION_LENGTH} characters.`;
  else if (options.length < MIN_OPTIONS) error = `Give at least ${MIN_OPTIONS} options.`;
  else if (options.length > MAX_OPTIONS) error = `Give at most ${MAX_OPTIONS} options.`;
  else if (options.some((option) => option.length > MAX_OPTION_LENGTH)) error = `Keep each option under ${MAX_OPTION_LENGTH} characters.`;
  else if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) error = 'Two options are the same.';

  if (error) return res.status(400).send(dashboardPage(await listPolls(), { question, options, error }));
  const code = await createPoll(question, options);
  res.redirect(303, `/p/${code}/screen`);
});

/** Loads the poll named in the path, redirecting lower-case codes to the canonical URL. */
async function pollFromPath(req: Request) {
  const code = normalizeCode(req.params.code);
  if (!CODE_PATTERN.test(code)) return { code, poll: null };
  return { code, poll: await getPoll(code) };
}

const noPoll = (req: Request) =>
  messagePage('No such poll', 'Check the code on the screen and try again.', { presenter: isPresenter(req) });

app.get('/p/:code', async (req, res) => {
  const { code, poll } = await pollFromPath(req);
  if (code !== req.params.code && CODE_PATTERN.test(code)) return res.redirect(`/p/${code}`);
  if (!poll) return res.status(404).send(noPoll(req));
  if (poll.status === 'closed') return res.redirect(`/p/${code}/results`);
  res.set('cache-control', 'no-store').send(votePage(poll, voterToken(code, deviceId(req, res))));
});

app.get('/p/:code/screen', async (req, res) => {
  const { code, poll } = await pollFromPath(req);
  if (!poll) return res.status(404).send(noPoll(req));
  if (poll.status === 'closed') return res.redirect(`/p/${code}/results`);
  // The join link uses whatever hostname the presenter opened, such as a custom domain.
  const joinUrl = `${req.protocol}://${req.host}/p/${code}`;
  const qr = await QRCode.toString(joinUrl, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#111827', light: '#ffffff' } });
  res.set('cache-control', 'no-store').send(screenPage(poll, joinUrl, qr, isPresenter(req) ? presenterToken(code) : null));
});

app.get('/p/:code/socket', async (req, res) => {
  const code = normalizeCode(req.params.code);
  if (!CODE_PATTERN.test(code)) return res.status(404).json({ error: 'No such poll' });
  if (!config.presenterPassword) return res.status(503).json({ error: 'PRESENTER_PASSWORD is not set.' });
  // Minting a sticky URL is an API call, so only open polls get one.
  if ((await pollStatus(code)) !== 'open') return res.status(404).json({ error: 'No open poll with this code' });
  // The ticket names the origin of the page asking, which the browser repeats in the upgrade's Origin header.
  const url = await socketUrl(code);
  const ticket = socketTicket(code, `${req.protocol}://${req.host}`);
  res.set('cache-control', 'no-store').json({ url: `${url}${url.includes('?') ? '&' : '?'}ticket=${encodeURIComponent(ticket)}` });
});

app.get('/p/:code/results', async (req, res) => {
  const { code, poll } = await pollFromPath(req);
  if (!poll) return res.status(404).send(noPoll(req));
  if (poll.status === 'open') {
    return res.send(messagePage('Still open', `Voting on this poll is still open. Vote at /p/${code}; the results appear here once the presenter closes it.`, { presenter: isPresenter(req) }));
  }
  res.send(resultsPage(poll, isPresenter(req)));
});

app.post('/p/:code/delete', requirePresenter, async (req, res) => {
  const { code, poll } = await pollFromPath(req);
  if (!poll) return res.status(404).send(noPoll(req));
  if (poll.status === 'open') return res.status(409).send(messagePage('Close it first', 'Close a poll from its big screen before you delete it.', { presenter: true }));
  await deletePoll(code);
  res.redirect(303, '/');
});

app.use((req, res) => {
  res.status(404).send(messagePage('Not found', 'There is nothing at this address.', { presenter: isPresenter(req) }));
});

const onError: ErrorRequestHandler = (error, req, res, _next) => {
  console.error(error);
  if (res.headersSent) return;
  res.status(500).send(messagePage('Something went wrong', 'The request failed. Try again in a moment.', { presenter: isPresenter(req) }));
};
app.use(onError);

const server = http.createServer(app);
const sockets = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 });

server.on('upgrade', (req, socket, head) => {
  // A client can reset the connection before the handshake is answered; without a listener
  // that error would end the process.
  socket.on('error', () => socket.destroy());
  const url = new URL(req.url ?? '/', 'http://localhost');
  const code = /^\/p\/([A-Z0-9]+)\/ws$/.exec(url.pathname)?.[1];
  if (!code || !CODE_PATTERN.test(code)) {
    socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    return;
  }
  // The socket lives on the deployment's own hostname, so its Origin is the page's hostname, not
  // this request's. A ticket from /p/<code>/socket says which page origin may open it, and a
  // page on any other origin, another *.gigadrive.app app included, is refused.
  const origin = req.headers.origin;
  if (!origin || !isSocketTicket(code, origin, url.searchParams.get('ticket'))) {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  sockets.handleUpgrade(req, socket, head, (ws) => attach(ws, code));
});

// On Gigadrive Network the platform captures this server and ignores the port.
const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => {
  console.log(`Live poll listening on http://localhost:${port}${config.onPlatform ? '' : ' (local mode: sockets connect without a sticky URL)'}`);
});
