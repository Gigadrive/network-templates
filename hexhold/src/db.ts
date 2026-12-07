// Games and seats in the SQLite database declared in gigadrive.yaml.
//
// A game's whole board lives in one JSON column with a version number. Every change reads the
// row, applies the rules, and writes it back only if the version is still the one it read, so two
// copies of the Function changing the same game at once cannot overwrite each other.

import { createHash, randomBytes, randomInt } from 'node:crypto';
import { createClient, LibsqlError } from '@libsql/client';
import { CODE_ALPHABET } from './config.js';
import type { Banner, GameState } from './game/rules.js';

const url = process.env.GIGADRIVE_DATABASE_MAIN_URL;
if (!url) {
  throw new Error('GIGADRIVE_DATABASE_MAIN_URL is not set. Deployments get it from gigadrive.yaml; locally, copy .env.example to .env.');
}

export const db = createClient({ url, authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN });

export type GameStatus = 'lobby' | 'active' | 'finished';

export interface Seat {
  seat: number;
  name: string;
  banner: Banner;
}

export interface GameRow {
  id: string;
  invite: string;
  status: GameStatus;
  turnSeconds: number;
  roundLimit: number;
  state: GameState | null;
  version: number;
  seats: Seat[];
}

const code = (length: number) => Array.from({ length }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
const newToken = () => randomBytes(32).toString('base64url');
/** Only a hash of each seat token is stored, so a copy of the database does not hand out seats. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const isConstraint = (error: unknown) => error instanceof LibsqlError && error.code.startsWith('SQLITE_CONSTRAINT');

/** Creates a game in its lobby with the host in seat 0, and returns the host's seat token. */
export async function createGame(input: { turnSeconds: number; roundLimit: number; name: string; banner: Banner }) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = code(10);
    const token = newToken();
    const now = new Date().toISOString();
    try {
      await db.batch(
        [
          {
            sql: `INSERT INTO games (id, invite, status, turn_seconds, round_limit, version, created_at, updated_at)
                  VALUES (?, ?, 'lobby', ?, ?, 0, ?, ?)`,
            args: [id, code(8), input.turnSeconds, input.roundLimit, now, now],
          },
          {
            sql: 'INSERT INTO seats (game_id, seat, name, banner, token_hash, joined_at) VALUES (?, 0, ?, ?, ?, ?)',
            args: [id, input.name, input.banner, hashToken(token), now],
          },
        ],
        'write'
      );
      return { id, token };
    } catch (error) {
      // A clash of random ids is rare; draw new ones.
      if (isConstraint(error)) continue;
      throw error;
    }
  }
  throw new Error('Could not find a free game id.');
}

export type JoinResult = { ok: true; token: string; gameId: string } | { ok: false; reason: string };

/** Takes the next free seat in a game that has not started, or says why not. */
export async function joinGame(invite: string, name: string, banner: Banner, maxPlayers: number): Promise<JoinResult> {
  const game = await gameByInvite(invite);
  if (!game) return { ok: false, reason: 'There is no game behind this invite.' };
  const token = newToken();
  const now = new Date().toISOString();
  try {
    const [inserted] = await db.batch(
      [
        {
          // The seat number, the lobby check and the player cap are read inside the same write, so
          // two people joining at once get different seats and never a seventh one.
          sql: `INSERT INTO seats (game_id, seat, name, banner, token_hash, joined_at)
                SELECT ?, (SELECT COALESCE(MAX(seat) + 1, 0) FROM seats WHERE game_id = ?), ?, ?, ?, ?
                WHERE EXISTS (SELECT 1 FROM games WHERE id = ? AND status = 'lobby')
                  AND (SELECT COUNT(*) FROM seats WHERE game_id = ?) < ?`,
          args: [game.id, game.id, name, banner, hashToken(token), now, game.id, game.id, maxPlayers],
        },
        // Bumping the version makes a start that read the old seat list try again.
        { sql: "UPDATE games SET version = version + 1, updated_at = ? WHERE id = ? AND status = 'lobby'", args: [now, game.id] },
      ],
      'write'
    );
    if (!inserted || inserted.rowsAffected === 0) {
      return { ok: false, reason: game.status === 'lobby' ? 'This game is full.' : 'This game has already started.' };
    }
    return { ok: true, token, gameId: game.id };
  } catch (error) {
    if (isConstraint(error)) return { ok: false, reason: 'Someone in this game already flies that banner. Pick another.' };
    throw error;
  }
}

function toRow(row: Record<string, unknown>, seats: Seat[]): GameRow {
  return {
    id: String(row.id),
    invite: String(row.invite),
    status: String(row.status) as GameStatus,
    turnSeconds: Number(row.turn_seconds),
    roundLimit: Number(row.round_limit),
    state: row.state === null ? null : (JSON.parse(String(row.state)) as GameState),
    version: Number(row.version),
    seats,
  };
}

export async function loadGame(id: string): Promise<GameRow | null> {
  const [games, seats] = await db.batch(
    [
      { sql: 'SELECT id, invite, status, turn_seconds, round_limit, state, version FROM games WHERE id = ?', args: [id] },
      { sql: 'SELECT seat, name, banner FROM seats WHERE game_id = ? ORDER BY seat', args: [id] },
    ],
    'read'
  );
  const row = games?.rows[0];
  if (!row) return null;
  return toRow(
    row,
    (seats?.rows ?? []).map((s) => ({ seat: Number(s.seat), name: String(s.name), banner: String(s.banner) as Banner }))
  );
}

export async function gameByInvite(invite: string): Promise<GameRow | null> {
  const { rows } = await db.execute({ sql: 'SELECT id FROM games WHERE invite = ?', args: [invite] });
  return rows[0] ? loadGame(String(rows[0].id)) : null;
}


/** The game and seat a token opens, or null. */
export async function seatByToken(token: string): Promise<{ gameId: string; seat: number } | null> {
  const { rows } = await db.execute({ sql: 'SELECT game_id, seat FROM seats WHERE token_hash = ?', args: [hashToken(token)] });
  return rows[0] ? { gameId: String(rows[0].game_id), seat: Number(rows[0].seat) } : null;
}

/**
 * Writes a changed game if nobody else changed it since `version` was read. Returns the new
 * version, or null when the write lost the race and the caller should read the game again.
 */
export async function saveGame(id: string, version: number, status: GameStatus, state: GameState): Promise<number | null> {
  const result = await db.execute({
    sql: 'UPDATE games SET status = ?, state = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?',
    args: [status, JSON.stringify(state), new Date().toISOString(), id, version],
  });
  return result.rowsAffected === 1 ? version + 1 : null;
}

/** Deletes lobbies nobody started within a week and finished games after 30 days. */
export async function pruneGames() {
  const lobbyCutoff = new Date(Date.now() - 7 * 86400_000).toISOString();
  const finishedCutoff = new Date(Date.now() - 30 * 86400_000).toISOString();
  const stale = `SELECT id FROM games WHERE (status = 'lobby' AND updated_at < ?) OR (status = 'finished' AND updated_at < ?)`;
  const [seats, games] = await db.batch(
    [
      { sql: `DELETE FROM seats WHERE game_id IN (${stale})`, args: [lobbyCutoff, finishedCutoff] },
      { sql: `DELETE FROM games WHERE id IN (${stale})`, args: [lobbyCutoff, finishedCutoff] },
    ],
    'write'
  );
  return { seats: seats?.rowsAffected ?? 0, games: games?.rowsAffected ?? 0 };
}
