// The live side of a poll: the tally and every open socket, held in this copy's memory.
//
// Sticky URLs (sticky.ts) send every voter and screen of a poll to the same copy, so this
// copy sees every vote and can push the new tally to every screen straight away. Votes are
// also written to the database within half a second, so a copy that is retired or restarted
// loses at most that much: the next connection loads the poll again from the database.

import { WebSocket, type RawData } from 'ws';
import { isPresenterToken, voterFromToken } from './auth.js';
import { closedAmong, closePoll, getPoll, loadVotes, saveVotes, type StoredVote } from './db.js';

interface Room {
  code: string;
  question: string;
  labels: string[];
  counts: number[];
  /** Device ID to the option it chose. */
  votes: Map<string, number>;
  closed: boolean;
  closing: boolean;
  voters: Set<WebSocket>;
  screens: Set<WebSocket>;
  tallyScheduled: boolean;
}

type ClientMessage =
  | { type: 'hello'; role: 'voter'; voter?: string }
  | { type: 'hello'; role: 'screen'; token?: string }
  | { type: 'vote'; option: number }
  | { type: 'close' };

const HELLO_TIMEOUT_MS = 10_000;
/** Screens redraw at most this often, however fast votes arrive. */
const TALLY_INTERVAL_MS = 150;
const FLUSH_INTERVAL_MS = 500;
/** The platform closes a socket after 15 idle minutes; a ping every 30 seconds keeps it open and finds dead peers. */
const PING_INTERVAL_MS = 30_000;

const rooms = new Map<string, Promise<Room | null>>();
const pendingVotes: StoredVote[] = [];
let flushTimer: NodeJS.Timeout | null = null;

function loadRoom(code: string): Promise<Room | null> {
  let room = rooms.get(code);
  if (!room) {
    room = (async () => {
      const [poll, votes] = await Promise.all([getPoll(code), loadVotes(code)]);
      if (!poll) return null;
      const counts = poll.options.map((option) => (poll.status === 'closed' ? option.votes : 0));
      if (poll.status === 'open') for (const position of votes.values()) counts[position] = (counts[position] ?? 0) + 1;
      return {
        code,
        question: poll.question,
        labels: poll.options.map((option) => option.label),
        counts,
        votes,
        closed: poll.status === 'closed',
        closing: false,
        voters: new Set(),
        screens: new Set(),
        tallyScheduled: false,
      } satisfies Room;
    })();
    rooms.set(code, room);
    // Only open polls stay in memory. A failed load, an unknown code or a closed poll is
    // looked up again by the next connection.
    room.then(
      (loaded) => {
        if (!loaded || loaded.closed) rooms.delete(code);
      },
      () => rooms.delete(code)
    );
  }
  return room;
}

const total = (room: Room) => room.counts.reduce((sum, count) => sum + count, 0);

function send(socket: WebSocket, message: object) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function broadcast(room: Room, message: object) {
  const payload = JSON.stringify(message);
  for (const socket of [...room.voters, ...room.screens]) {
    if (socket.readyState === WebSocket.OPEN) socket.send(payload);
  }
}

function scheduleTally(room: Room) {
  if (room.tallyScheduled) return;
  room.tallyScheduled = true;
  setTimeout(() => {
    room.tallyScheduled = false;
    if (!room.closed) broadcast(room, { type: 'tally', counts: room.counts, total: total(room), connected: room.voters.size });
  }, TALLY_INTERVAL_MS);
}

let flushChain = Promise.resolve();

/** Writes every queued vote. Flushes run one after another, so closing a poll waits for the one in flight. */
function flushVotes(): Promise<void> {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  const run = flushChain.then(async () => {
    const batch = pendingVotes.splice(0, pendingVotes.length);
    try {
      await saveVotes(batch);
    } catch (error) {
      console.error('Could not store votes, retrying in 2 seconds:', error);
      pendingVotes.unshift(...batch);
      flushTimer ??= setTimeout(() => void flushVotes().catch(() => {}), 2_000);
      throw error;
    }
    // A vote is stored only while its poll is open. If another copy closed the poll, which
    // happens when a deploy splits a live poll across two deployments, this side switches to
    // the stored final results instead of carrying on.
    const closedElsewhere = await closedAmong([...new Set(batch.map((vote) => vote.code))]).catch(() => []);
    for (const code of closedElsewhere) {
      const room = await rooms.get(code)?.catch(() => null);
      if (room && !room.closed) await finish(room).catch((error: unknown) => console.error(`Could not finish poll ${code}:`, error));
    }
  });
  flushChain = run.catch(() => {});
  return run;
}

/** Sends the stored final results to every socket of a closed poll, then lets the sockets go. */
async function finish(room: Room) {
  const poll = await getPoll(room.code);
  room.closed = true;
  room.counts = poll ? poll.options.map((option) => option.votes) : room.counts;
  broadcast(room, { type: 'closed', counts: room.counts, total: total(room) });
  // The results are in the database now; free the sockets, which count against the plan's Concurrency.
  setTimeout(() => {
    for (const socket of [...room.voters, ...room.screens]) socket.close(1000, 'Poll closed');
    rooms.delete(room.code);
  }, 1_000);
}

function queueVote(vote: StoredVote) {
  pendingVotes.push(vote);
  flushTimer ??= setTimeout(() => void flushVotes().catch(() => {}), FLUSH_INTERVAL_MS);
}

async function close(room: Room) {
  if (room.closed || room.closing) return;
  room.closing = true;
  try {
    await flushVotes();
    await closePoll(room.code);
    await finish(room);
  } catch (error) {
    room.closing = false;
    throw error;
  }
}

function parse(data: RawData): ClientMessage | null {
  try {
    const message: unknown = JSON.parse(data.toString());
    return typeof message === 'object' && message !== null && 'type' in message ? (message as ClientMessage) : null;
  } catch {
    return null;
  }
}

/** Takes over a socket that connected to /p/<code>/ws. */
export function attach(socket: WebSocket, code: string) {
  let room: Room | null = null;
  let role: 'voter' | 'screen' | null = null;
  let deviceId: string | null = null;
  let presenter = false;

  const helloTimer = setTimeout(() => socket.close(4000, 'No hello'), HELLO_TIMEOUT_MS);
  trackLiveness(socket);
  // A broken connection or an oversized frame ends here; 'close' follows and cleans up.
  socket.on('error', () => socket.terminate());

  socket.on('message', async (data) => {
    const message = parse(data);
    if (!message) return send(socket, { type: 'error', message: 'That message was not understood.' });

    if (message.type === 'hello') {
      if (role) return;
      // A voter ID counts only when the voting page signed it, so a script cannot invent one per socket.
      const voter = message.role === 'voter' ? voterFromToken(code, message.voter) : null;
      if (message.role === 'voter' && !voter) return socket.close(4001, 'Reload the page to vote');
      clearTimeout(helloTimer);
      role = message.role === 'screen' ? 'screen' : 'voter';
      deviceId = voter;
      presenter = message.role === 'screen' && isPresenterToken(code, message.token);
      try {
        room = await loadRoom(code);
      } catch (error) {
        console.error(`Could not load poll ${code}:`, error);
        return socket.close(1011, 'Could not load the poll');
      }
      if (!room) return socket.close(4004, 'No such poll');
      if (socket.readyState !== WebSocket.OPEN) return;

      (role === 'screen' ? room.screens : room.voters).add(socket);
      send(socket, {
        type: 'state',
        question: room.question,
        options: room.labels,
        counts: room.counts,
        total: total(room),
        connected: room.voters.size,
        closed: room.closed,
        yourVote: deviceId === null ? null : (room.votes.get(deviceId) ?? null),
        presenter,
      });
      if (room.closed) setTimeout(() => socket.close(1000, 'Poll closed'), 1_000);
      else scheduleTally(room);
      return;
    }

    if (!room) return send(socket, { type: 'error', message: 'Say hello first.' });

    if (message.type === 'vote') {
      if (role !== 'voter' || !deviceId) return;
      if (room.closed || room.closing) return send(socket, { type: 'error', message: 'This poll is closed.' });
      const option = message.option;
      if (!Number.isInteger(option) || option < 0 || option >= room.labels.length) {
        return send(socket, { type: 'error', message: 'That option does not exist.' });
      }
      const earlier = room.votes.get(deviceId);
      if (earlier !== undefined) return send(socket, { type: 'voted', option: earlier });

      room.votes.set(deviceId, option);
      room.counts[option] = (room.counts[option] ?? 0) + 1;
      queueVote({ code: room.code, deviceId, position: option, at: new Date().toISOString() });
      send(socket, { type: 'voted', option });
      scheduleTally(room);
      return;
    }

    if (message.type === 'close') {
      if (!presenter) return send(socket, { type: 'error', message: 'Only the presenter can close the poll.' });
      try {
        await close(room);
      } catch (error) {
        console.error(`Could not close poll ${code}:`, error);
        send(socket, { type: 'error', message: 'Could not close the poll. Try again.' });
      }
    }
  });

  socket.on('close', () => {
    clearTimeout(helloTimer);
    if (!room) return;
    room.voters.delete(socket);
    room.screens.delete(socket);
    if (!room.closed) scheduleTally(room);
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
