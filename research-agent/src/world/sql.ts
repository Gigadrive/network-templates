import type { Client, InArgs, Row, Transaction } from '@libsql/client';

/** Anything that runs a statement: the client itself or an open transaction. */
export type Executor = Pick<Client | Transaction, 'execute'>;

export async function first(executor: Executor, sql: string, args: InArgs = []): Promise<Row | undefined> {
  const result = await executor.execute({ sql, args });
  return result.rows[0];
}

export async function all(executor: Executor, sql: string, args: InArgs = []): Promise<Row[]> {
  return (await executor.execute({ sql, args })).rows;
}

export async function run(executor: Executor, sql: string, args: InArgs = []): Promise<void> {
  await executor.execute({ sql, args });
}

// Writes from this process take turns, so two of them never hold the write lock on the local
// SQLite file at once. The queue is kept on globalThis because Next.js bundles this module into
// several server layers, each with its own module scope.
const turnKey = Symbol.for('research-agent/world/write-turn/v1');
const store = globalThis as typeof globalThis & Record<symbol, Promise<unknown> | undefined>;

function isBusy(error: unknown): boolean {
  const text = error instanceof Error ? `${(error as { code?: string }).code ?? ''} ${error.message}` : '';
  return /SQLITE_BUSY|SQLITE_LOCKED|database is locked/i.test(text);
}

/**
 * Runs `fn` when it is this process's turn to write, and runs it again with a short, non-blocking
 * backoff while the database is busy (another process, such as another Function instance or
 * Drizzle Kit, can hold the lock for a moment).
 */
export function inWriteTurn<T>(fn: () => Promise<T>): Promise<T> {
  const attempt = async (): Promise<T> => {
    for (let tries = 1; ; tries++) {
      try {
        return await fn();
      } catch (error) {
        if (tries < 8 && isBusy(error)) {
          await new Promise((resolve) => setTimeout(resolve, 25 * 2 ** tries));
          continue;
        }
        throw error;
      }
    }
  };
  const previous = store[turnKey] ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(attempt);
  store[turnKey] = next.catch(() => undefined);
  return next;
}

/** Runs `fn` in one write transaction and commits it, or rolls everything back when `fn` throws. */
export function writeTransaction<T>(client: Client, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return inWriteTurn(async () => {
    const tx = await client.transaction('write');
    try {
      const result = await fn(tx);
      await tx.commit();
      return result;
    } catch (error) {
      if (!tx.closed) await tx.rollback().catch(() => undefined);
      throw error;
    } finally {
      tx.close();
    }
  });
}
