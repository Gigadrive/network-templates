// Rooms and the saved state of their puzzles, in the SQLite database declared in gigadrive.yaml.
// The copy that holds a room keeps the live state in memory (rooms.ts) and writes it here every
// couple of seconds, so a copy that stops takes at most that much with it.

import { createHmac, randomInt } from 'node:crypto';
import { createClient, LibsqlError } from '@libsql/client';
import { CODE_ALPHABET, CODE_LENGTH, ROOM_RETENTION_DAYS, ROOMS_PER_HOUR, ROOMS_PER_VISITOR_PER_HOUR } from './config.js';

const url = process.env.GIGADRIVE_DATABASE_MAIN_URL;
if (!url) {
  throw new Error('GIGADRIVE_DATABASE_MAIN_URL is not set. Deployments get it from gigadrive.yaml; locally, copy .env.example to .env.');
}

export const db = createClient({ url, authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN });

export interface StoredPlayer {
  id: string;
  name: string;
  color: string;
  /** Pieces this player fitted to another piece or into the frame. */
  fitted: number;
}

/** What is saved of a puzzle in progress. Groups are `[id, x, y, locked]`. */
export interface PuzzleState {
  groups: [number, number, number, 0 | 1][];
  pieceGroup: number[];
  players: StoredPlayer[];
}

export interface Room {
  code: string;
  /** A built-in picture's name, or `photo`. */
  picture: string;
  /** Where the photo is stored: an object key in the bucket, or a file name in uploads/. */
  photoKey: string | null;
  aspect: number;
  cols: number;
  rows: number;
  /** Seeds the shape of every piece's edges, which each browser draws for itself. */
  seed: number;
  state: PuzzleState;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export type NewRoom = Omit<Room, 'code' | 'createdAt' | 'startedAt' | 'finishedAt'>;

function newCode(): string {
  return Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
}

/** A fresh, unused room code. The room itself is written by createRoom once its photo is stored. */
export async function reserveCode(): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode();
    const { rows } = await db.execute({ sql: 'SELECT 1 FROM rooms WHERE code = ?', args: [code] });
    if (rows.length === 0) return code;
  }
  throw new Error('Could not find a free room code.');
}

export async function createRoom(code: string, room: NewRoom, creator: string): Promise<void> {
  const now = new Date().toISOString();
  try {
    await db.execute({
      sql: `INSERT INTO rooms (code, picture, photo_key, aspect, cols, rows, seed, state, creator, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [code, room.picture, room.photoKey, room.aspect, room.cols, room.rows, room.seed, JSON.stringify(room.state), creator, now, now],
    });
  } catch (error) {
    // 31^8 codes make a collision between reserving and writing all but impossible.
    if (error instanceof LibsqlError && error.code.startsWith('SQLITE_CONSTRAINT')) throw new Error('That room code was just taken.');
    throw error;
  }
}

export async function getRoom(code: string): Promise<Room | null> {
  const { rows } = await db.execute({
    sql: 'SELECT code, picture, photo_key, aspect, cols, rows, seed, state, created_at, started_at, finished_at FROM rooms WHERE code = ?',
    args: [code],
  });
  const row = rows[0];
  if (!row) return null;
  return {
    code: String(row.code),
    picture: String(row.picture),
    photoKey: row.photo_key === null ? null : String(row.photo_key),
    aspect: Number(row.aspect),
    cols: Number(row.cols),
    rows: Number(row.rows),
    seed: Number(row.seed),
    state: JSON.parse(String(row.state)) as PuzzleState,
    createdAt: String(row.created_at),
    startedAt: row.started_at === null ? null : String(row.started_at),
    finishedAt: row.finished_at === null ? null : String(row.finished_at),
  };
}

export async function saveState(code: string, state: PuzzleState, startedAt: string | null, finishedAt: string | null): Promise<void> {
  await db.execute({
    sql: 'UPDATE rooms SET state = ?, started_at = ?, finished_at = ?, updated_at = ? WHERE code = ?',
    args: [JSON.stringify(state), startedAt, finishedAt, new Date().toISOString(), code],
  });
}

/**
 * The key that turns an IP address into the value stored in `rooms.creator`. It is generated
 * once by the migration, so the database never holds an address in a form that can be read back.
 */
let secret: Promise<string> | null = null;
export async function visitorId(ip: string): Promise<string> {
  secret ??= db.execute("SELECT value FROM settings WHERE name = 'visitor_key'").then(({ rows }) => String(rows[0]?.value ?? ''));
  const key = await secret;
  return createHmac('sha256', key).update(ip).digest('hex').slice(0, 32);
}

/** Why a new room may not be made right now, or null when it may. */
export async function roomLimitReached(creator: string): Promise<string | null> {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const [mine, all] = await db.batch(
    [
      { sql: 'SELECT COUNT(*) AS n FROM rooms WHERE creator = ? AND created_at > ?', args: [creator, since] },
      { sql: 'SELECT COUNT(*) AS n FROM rooms WHERE created_at > ?', args: [since] },
    ],
    'read'
  );
  if (Number(mine?.rows[0]?.n ?? 0) >= ROOMS_PER_VISITOR_PER_HOUR) {
    return `You have started ${ROOMS_PER_VISITOR_PER_HOUR} puzzles in the last hour. Try again later.`;
  }
  if (Number(all?.rows[0]?.n ?? 0) >= ROOMS_PER_HOUR) return 'A lot of puzzles were made in the last hour. Try again in a few minutes.';
  return null;
}

/** Rooms nobody has touched for ROOM_RETENTION_DAYS, oldest first, with their photo's key. */
export async function staleRooms(limit = 20): Promise<{ code: string; photoKey: string | null }[]> {
  const before = new Date(Date.now() - ROOM_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { rows } = await db.execute({
    sql: 'SELECT code, photo_key FROM rooms WHERE updated_at < ? ORDER BY updated_at LIMIT ?',
    args: [before, limit],
  });
  return rows.map((row) => ({ code: String(row.code), photoKey: row.photo_key === null ? null : String(row.photo_key) }));
}

export async function deleteRoom(code: string): Promise<void> {
  await db.execute({ sql: 'DELETE FROM rooms WHERE code = ?', args: [code] });
}
