// Changing a game: playing an action, starting from the lobby, and ending a turn whose time ran out.
//
// Every change reads the game from the database, applies the rules, and saves it only if nobody
// saved in between (db.ts); a lost race reads again and retries. That keeps the copy holding the
// sockets and the queue consumer, which may run on another copy, from overwriting each other.
//
// Turn deadlines: whenever a turn starts, a message is sent to the `turns` queue to arrive at the
// deadline. If the turn is still the same one when it arrives, the consumer ends it, which starts
// the next player's turn and sends the next message. So a game moves on while everyone is away.

import { queue, RetryLaterError } from '@gigadrive/sdk';
import { config } from './config.js';
import { loadGame, pruneGames, saveGame, type GameRow, type GameStatus } from './db.js';
import { generateMap } from './game/mapgen.js';
import { applyAction, endTurn, isBuildKind, RuleError, startGame, type Action, type GameState } from './game/rules.js';
import { nudgeRemote } from './sticky.js';

export type TurnMessage = { kind: 'deadline'; game: string; seq: number } | { kind: 'cleanup' };

// Inside a Function the queue authenticates and verifies deliveries with the Function's own credential.
const turns = config.onPlatform ? queue<TurnMessage>('turns') : null;

/** A turn whose deadline passed this long ago is ended by the next browser that checks in. */
const OVERDUE_GRACE_MS = 20_000;

/** The sockets of this copy, told about changes made here (rooms.ts sets it). */
let announceLocally: (game: GameRow) => void = () => {};
export const onChange = (listener: (game: GameRow) => void) => {
  announceLocally = listener;
};

type Change = { status: GameStatus; state: GameState } | null;

/** Reads, changes and saves a game, retrying when another copy saved first. Returns the saved game, or null for no change. */
async function update(gameId: string, change: (game: GameRow) => Change): Promise<GameRow | null> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const before = await loadGame(gameId);
    if (!before) throw new RuleError('This game no longer exists.');
    const next = change(before);
    if (!next) return null;
    const version = await saveGame(gameId, before.version, next.status, next.state);
    if (version === null) continue;
    const after: GameRow = { ...before, status: next.status, state: next.state, version };
    // A new turn gets its own deadline.
    if (after.status === 'active' && after.state && after.state.seq !== before.state?.seq) await scheduleDeadline(after);
    announceLocally(after);
    return after;
  }
  throw new Error(`Game ${gameId} kept changing under this request.`);
}

/** Plays one action for a seat. Throws a RuleError the player should read when it is not allowed. */
export function play(gameId: string, seat: number, action: Action) {
  return update(gameId, (game) => {
    if (game.status === 'lobby' || !game.state) throw new RuleError('The game has not started yet.');
    const state = structuredClone(game.state);
    applyAction(state, seat, action, new Date());
    return { status: state.status, state };
  });
}

/** The host starts the game once at least two players have joined. */
export function start(gameId: string, seat: number, minPlayers: number) {
  return update(gameId, (game) => {
    if (game.status !== 'lobby') throw new RuleError('The game has already started.');
    if (seat !== 0) throw new RuleError('Only the player who created the game can start it.');
    if (game.seats.length < minPlayers) throw new RuleError(`At least ${minPlayers} players are needed. Share the invite link.`);
    const seed = Math.floor(Math.random() * 2 ** 31);
    const map = generateMap(seed, game.seats.length);
    const state: GameState = {
      width: map.width,
      height: map.height,
      terrain: map.terrain,
      seed,
      round: 1,
      roundLimit: game.roundLimit,
      turn: 0,
      seq: 0,
      turnSeconds: game.turnSeconds,
      deadline: null,
      players: game.seats.map((s) => ({
        seat: s.seat,
        name: s.name,
        banner: s.banner,
        eliminated: false,
        founded: false,
        explored: '0'.repeat(map.width * map.height),
        lastActive: 1,
      })),
      units: [],
      holds: [],
      nextId: 1,
      log: [],
      status: 'active',
      winner: null,
      outcome: null,
    };
    startGame(state, map.starts, new Date());
    state.seq = 1;
    return { status: 'active', state };
  });
}

/**
 * Ends turn `seq` of a game if it is still running and its deadline has passed. Returns how long
 * to wait when the deadline is still ahead, which happens only if a message arrives early.
 */
export async function expire(gameId: string, seq: number): Promise<{ waitMs: number } | null> {
  let waitMs = 0;
  const changed = await update(gameId, (game) => {
    const state = game.state;
    if (game.status !== 'active' || !state || state.seq !== seq || !state.deadline) return null;
    const left = Date.parse(state.deadline) - Date.now();
    if (left > 1_000) {
      waitMs = left;
      return null;
    }
    const next = structuredClone(state);
    endTurn(next, new Date(), true);
    return { status: next.status, state: next };
  });
  if (changed) await nudgeRemote(gameId);
  return waitMs > 0 ? { waitMs } : null;
}

/**
 * Ends the current turn if its deadline passed a while ago. The queue normally does this on time;
 * this is the fallback a browser triggers when it checks in, should a message ever go missing.
 */
export async function expireIfOverdue(game: GameRow) {
  const state = game.state;
  if (game.status !== 'active' || !state?.deadline) return;
  if (Date.parse(state.deadline) + OVERDUE_GRACE_MS > Date.now()) return;
  await expire(game.id, state.seq);
}

const localTimers = new Map<string, NodeJS.Timeout>();

async function scheduleDeadline(game: GameRow) {
  const state = game.state!;
  if (!state.deadline) return;
  const at = new Date(state.deadline);

  if (!turns) {
    // On your machine there is no queue: a timer in this process stands in for it.
    clearTimeout(localTimers.get(game.id));
    const fire = (delay: number) =>
      localTimers.set(
        game.id,
        setTimeout(() => {
          expire(game.id, state.seq)
            .then((wait) => wait && fire(wait.waitMs + 250))
            .catch((error: unknown) => console.error(`Could not end a turn of game ${game.id}:`, error));
        }, delay)
      );
    fire(Math.max(0, at.getTime() - Date.now()) + 250);
    return;
  }

  // The key makes a repeated send for the same turn (a retried request) queue one message.
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await turns.send({ kind: 'deadline', game: game.id, seq: state.seq }, { at, deduplicationKey: `deadline:${game.id}:${state.seq}` });
      return;
    } catch (error) {
      console.error(`Could not queue the deadline for game ${game.id}, turn ${state.seq} (attempt ${attempt}):`, error);
      await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
    }
  }
}

/** The push consumer for the `turns` queue: verifies the delivery's signature, then runs it. */
export const handleTurnDelivery = turns?.handler(async (message) => {
  if (message.kind === 'cleanup') {
    const pruned = await pruneGames();
    console.log(`Pruned ${pruned.games} old games.`);
    return;
  }
  if (message.kind === 'deadline') {
    const wait = await expire(message.game, message.seq);
    // Arrived early: come back when the deadline is due, without spending an attempt.
    if (wait) throw new RetryLaterError(Math.ceil(wait.waitMs / 1000));
  }
});

/** Reads an action from a request body, or returns null when it is not one. */
export function parseAction(raw: unknown): Action | { type: 'start' } | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const a = raw as Record<string, unknown>;
  const int = (value: unknown): value is number => Number.isSafeInteger(value);
  switch (a.type) {
    case 'start':
    case 'end':
      return { type: a.type };
    case 'move':
      return int(a.unit) && int(a.to) ? { type: 'move', unit: a.unit, to: a.to } : null;
    case 'attack':
      return int(a.unit) && int(a.target) ? { type: 'attack', unit: a.unit, target: a.target } : null;
    case 'found':
      return int(a.unit) ? { type: 'found', unit: a.unit } : null;
    case 'build':
      return int(a.hold) && isBuildKind(a.item) ? { type: 'build', hold: a.hold, item: a.item } : null;
    default:
      return null;
  }
}
