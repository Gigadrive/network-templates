/**
 * The streaming half of the World: run streams kept as rows of `wf_stream_chunks`.
 *
 * A chunk's index is taken in the transaction that inserts it, one past the stream's last, so a
 * reader sees chunks in order with no gaps. The end of a stream is a row with `eof = 1` after the
 * last chunk. Writers and readers can be different Function instances, so a reader polls the
 * table for rows past the last one it delivered.
 */
import type { Client } from '@libsql/client';
import type { StreamChunksResponse, Streamer } from '@workflow/world';

import { all, first, run, writeTransaction, type Executor } from './sql';

const POLL_INTERVAL_MS = 400;
const READ_BATCH = 32;

type ChunkRow = { idx: number; data: Uint8Array | null; eof: boolean };

function toBytes(chunk: string | Uint8Array): Uint8Array {
  return typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk;
}

async function lastRow(db: Executor, runId: string, name: string): Promise<{ idx: number; eof: boolean } | undefined> {
  const row = await first(
    db,
    'SELECT idx, eof FROM wf_stream_chunks WHERE run_id = ? AND name = ? ORDER BY idx DESC LIMIT 1',
    [runId, name]
  );
  return row ? { idx: Number(row.idx), eof: Number(row.eof) === 1 } : undefined;
}

async function rowsAfter(db: Executor, runId: string, name: string, afterIdx: number, limit: number): Promise<ChunkRow[]> {
  const rows = await all(
    db,
    'SELECT idx, data, eof FROM wf_stream_chunks WHERE run_id = ? AND name = ? AND idx > ? ORDER BY idx LIMIT ?',
    [runId, name, afterIdx, limit]
  );
  return rows.map((row) => ({
    idx: Number(row.idx),
    data: row.data ? new Uint8Array(row.data as ArrayBuffer) : null,
    eof: Number(row.eof) === 1,
  }));
}

/** Data chunks written so far (the end marker is not one), and whether the stream has ended. */
async function info(db: Executor, runId: string, name: string): Promise<{ count: number; done: boolean }> {
  const last = await lastRow(db, runId, name);
  if (!last) return { count: 0, done: false };
  return { count: last.eof ? last.idx - 1 : last.idx, done: last.eof };
}

export function createStreamer(client: Client): Streamer {
  /** Appends chunks, and optionally the end marker, in one transaction. An ended stream takes nothing more. */
  const append = (runId: string, name: string, chunks: Uint8Array[], eof: boolean) =>
    writeTransaction(client, async (tx) => {
      const last = await lastRow(tx, runId, name);
      if (last?.eof) return;
      let idx = last?.idx ?? 0;
      for (const chunk of chunks) {
        idx++;
        await run(tx, 'INSERT INTO wf_stream_chunks (run_id, name, idx, data, eof) VALUES (?, ?, ?, ?, 0)', [
          runId,
          name,
          idx,
          chunk,
        ]);
      }
      if (eof) {
        await run(tx, 'INSERT INTO wf_stream_chunks (run_id, name, idx, data, eof) VALUES (?, ?, ?, NULL, 1)', [
          runId,
          name,
          idx + 1,
        ]);
      }
    });

  return {
    streams: {
      async write(runId, name, chunk) {
        await append(await runId, name, [toBytes(chunk)], false);
      },
      async writeMulti(runId, name, chunks) {
        if (chunks.length > 0) await append(await runId, name, chunks.map(toBytes), false);
      },
      async close(runId, name) {
        await append(await runId, name, [], true);
      },
      async list(runId) {
        const rows = await all(client, 'SELECT DISTINCT name FROM wf_stream_chunks WHERE run_id = ? ORDER BY name', [runId]);
        return rows.map((row) => String(row.name));
      },
      async getChunks(runId, name, options): Promise<StreamChunksResponse> {
        const limit = options?.limit ?? 100;
        let start = 0;
        if (options?.cursor) {
          const parsed = Number(Buffer.from(options.cursor, 'base64').toString('utf8'));
          if (Number.isInteger(parsed) && parsed >= 0) start = parsed;
        }
        const rows = await rowsAfter(client, runId, name, start, limit + 1);
        const data: { index: number; data: Uint8Array }[] = [];
        let done = false;
        let hasMore = false;
        for (const row of rows) {
          if (row.eof) {
            done = true;
            break;
          }
          if (data.length === limit) {
            hasMore = true;
            break;
          }
          data.push({ index: row.idx - 1, data: row.data ?? new Uint8Array() });
        }
        if (!done && !hasMore) done = (await info(client, runId, name)).done;
        return {
          data,
          cursor: hasMore ? Buffer.from(String(start + data.length)).toString('base64') : null,
          hasMore,
          done,
        };
      },
      async getInfo(runId, name) {
        const { count, done } = await info(client, runId, name);
        return { tailIndex: count - 1, done };
      },
      async get(runId, name, startIndex = 0) {
        // Rows are numbered from 1; `startIndex` counts data chunks from 0.
        let lastIdx = startIndex;
        let closed = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        return new ReadableStream<Uint8Array>({
          async start() {
            if (startIndex < 0) lastIdx = Math.max(0, (await info(client, runId, name)).count + startIndex);
          },
          async pull(controller) {
            // Deliver the next batch, or wait and look again until there is one.
            while (!closed) {
              const rows = await rowsAfter(client, runId, name, lastIdx, READ_BATCH);
              let delivered = false;
              for (const row of rows) {
                lastIdx = row.idx;
                if (row.eof) {
                  closed = true;
                  controller.close();
                  return;
                }
                if (row.data && row.data.byteLength > 0) {
                  controller.enqueue(row.data);
                  delivered = true;
                }
              }
              if (delivered) return;
              await new Promise((resolve) => {
                timer = setTimeout(resolve, POLL_INTERVAL_MS);
              });
            }
          },
          cancel() {
            closed = true;
            if (timer) clearTimeout(timer);
          },
        });
      },
    },
  };
}
