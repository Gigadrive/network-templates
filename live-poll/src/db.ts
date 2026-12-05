// Polls, their options and every vote, in the SQLite database declared in gigadrive.yaml.
// The copy that holds a poll keeps its live tally in memory (rooms.ts); this file is what
// survives it: the question, each vote as it is cast, and the final counts once it closes.

import { randomInt } from 'node:crypto';
import { createClient, LibsqlError } from '@libsql/client';
import { CODE_ALPHABET, CODE_LENGTH } from './config.js';

const url = process.env.GIGADRIVE_DATABASE_MAIN_URL;
if (!url) {
  throw new Error('GIGADRIVE_DATABASE_MAIN_URL is not set. Deployments get it from gigadrive.yaml; locally, copy .env.example to .env.');
}

export const db = createClient({ url, authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN });

export type PollStatus = 'open' | 'closed';

export interface Poll {
  code: string;
  question: string;
  status: PollStatus;
  options: { label: string; votes: number }[];
  /** Final total for a closed poll, the votes stored so far for an open one. */
  totalVotes: number;
  createdAt: string;
  closedAt: string | null;
}

export interface PollSummary {
  code: string;
  question: string;
  status: PollStatus;
  votes: number;
  createdAt: string;
}

export interface StoredVote {
  code: string;
  deviceId: string;
  position: number;
  at: string;
}

function newCode(): string {
  return Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
}

/** Stores a new open poll under a fresh join code and returns the code. */
export async function createPoll(question: string, options: string[]): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode();
    try {
      await db.batch(
        [
          { sql: "INSERT INTO polls (code, question, status, created_at) VALUES (?, ?, 'open', ?)", args: [code, question, new Date().toISOString()] },
          ...options.map((label, position) => ({
            sql: 'INSERT INTO poll_options (poll_code, position, label) VALUES (?, ?, ?)',
            args: [code, position, label],
          })),
        ],
        'write'
      );
      return code;
    } catch (error) {
      // 31^6 codes make a collision rare; when one happens, draw another code.
      if (error instanceof LibsqlError && error.code.startsWith('SQLITE_CONSTRAINT')) continue;
      throw error;
    }
  }
  throw new Error('Could not find a free join code.');
}

export async function getPoll(code: string): Promise<Poll | null> {
  const [polls, options, total] = await db.batch(
    [
      { sql: 'SELECT code, question, status, total_votes, created_at, closed_at FROM polls WHERE code = ?', args: [code] },
      { sql: 'SELECT label, votes FROM poll_options WHERE poll_code = ? ORDER BY position', args: [code] },
      { sql: 'SELECT COUNT(*) AS n FROM votes WHERE poll_code = ?', args: [code] },
    ],
    'read'
  );
  const row = polls?.rows[0];
  if (!row) return null;
  const status = String(row.status) as PollStatus;
  return {
    code: String(row.code),
    question: String(row.question),
    status,
    options: (options?.rows ?? []).map((option) => ({ label: String(option.label), votes: Number(option.votes) })),
    totalVotes: status === 'closed' ? Number(row.total_votes) : Number(total?.rows[0]?.n ?? 0),
    createdAt: String(row.created_at),
    closedAt: row.closed_at === null ? null : String(row.closed_at),
  };
}

export async function pollStatus(code: string): Promise<PollStatus | null> {
  const { rows } = await db.execute({ sql: 'SELECT status FROM polls WHERE code = ?', args: [code] });
  return rows[0] ? (String(rows[0].status) as PollStatus) : null;
}

/** Which of these polls are closed: a copy still holding one of them open learns it was closed elsewhere. */
export async function closedAmong(codes: string[]): Promise<string[]> {
  if (codes.length === 0) return [];
  const { rows } = await db.execute({
    sql: `SELECT code FROM polls WHERE status = 'closed' AND code IN (${codes.map(() => '?').join(', ')})`,
    args: codes,
  });
  return rows.map((row) => String(row.code));
}

export async function listPolls(limit = 50): Promise<PollSummary[]> {
  const { rows } = await db.execute({
    sql: `SELECT code, question, status, created_at,
            (SELECT COUNT(*) FROM votes WHERE votes.poll_code = polls.code) AS votes
          FROM polls ORDER BY created_at DESC LIMIT ?`,
    args: [limit],
  });
  return rows.map((row) => ({
    code: String(row.code),
    question: String(row.question),
    status: String(row.status) as PollStatus,
    votes: Number(row.votes),
    createdAt: String(row.created_at),
  }));
}

/** Every vote stored for a poll, so a copy that picks the poll up later knows who already voted. */
export async function loadVotes(code: string): Promise<Map<string, number>> {
  const { rows } = await db.execute({ sql: 'SELECT device_id, position FROM votes WHERE poll_code = ?', args: [code] });
  return new Map(rows.map((row) => [String(row.device_id), Number(row.position)]));
}

/** Writes a batch of votes. A device's first vote wins, and nothing is written to a closed poll. */
export async function saveVotes(votes: StoredVote[]) {
  if (votes.length === 0) return;
  await db.batch(
    votes.map((vote) => ({
      sql: `INSERT OR IGNORE INTO votes (poll_code, device_id, position, voted_at)
            SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM polls WHERE code = ? AND status = 'open')`,
      args: [vote.code, vote.deviceId, vote.position, vote.at, vote.code],
    })),
    'write'
  );
}

/** Closes a poll and stores its final counts per option. Closing a closed poll changes nothing. */
export async function closePoll(code: string) {
  await db.batch(
    [
      {
        sql: `UPDATE poll_options
              SET votes = (SELECT COUNT(*) FROM votes WHERE votes.poll_code = poll_options.poll_code AND votes.position = poll_options.position)
              WHERE poll_code = ? AND EXISTS (SELECT 1 FROM polls WHERE code = ? AND status = 'open')`,
        args: [code, code],
      },
      {
        sql: `UPDATE polls SET status = 'closed', closed_at = ?,
                total_votes = (SELECT COUNT(*) FROM votes WHERE poll_code = ?)
              WHERE code = ? AND status = 'open'`,
        args: [new Date().toISOString(), code, code],
      },
    ],
    'write'
  );
}

export async function deletePoll(code: string) {
  await db.batch(
    [
      { sql: 'DELETE FROM votes WHERE poll_code = ?', args: [code] },
      { sql: 'DELETE FROM poll_options WHERE poll_code = ?', args: [code] },
      { sql: 'DELETE FROM polls WHERE code = ?', args: [code] },
    ],
    'write'
  );
}
