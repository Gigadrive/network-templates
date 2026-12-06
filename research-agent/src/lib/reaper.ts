import { inArray } from 'drizzle-orm';
import { getRun } from 'workflow/api';

import { db, schema } from '@/db';

import { closeResearch } from './outcome';

/** A question still unfinished after this long is given up: its microVMs have stopped on their own by then. */
const MAX_RUN_MS = 30 * 60_000;
/** A question whose workflow never got a run id after this long never started. */
const MAX_START_MS = 2 * 60_000;

/**
 * Closes questions whose workflow is no longer alive: it was cancelled, failed outside a step,
 * ran out of queue attempts, or never started. Each is marked as stopped, its unused tokens go
 * back to the day's allowance, and its microVMs are stopped. The pages call this when they load,
 * so nothing stays "Researching" for ever. Usually there is nothing to do and it is one query.
 */
export async function closeAbandonedResearch(): Promise<void> {
  const open = await db
    .select({ id: schema.research.id, runId: schema.research.runId, createdAt: schema.research.createdAt })
    .from(schema.research)
    .where(inArray(schema.research.status, ['queued', 'running']))
    .limit(20);

  for (const row of open) {
    const age = Date.now() - row.createdAt;
    let reason: string | null = null;
    if (!row.runId) {
      if (age > MAX_START_MS) reason = 'The workflow never started.';
    } else {
      const run = getRun(row.runId);
      const status = await run.status.catch(() => null);
      if (status === 'failed' || status === 'cancelled') reason = `The workflow ${status === 'failed' ? 'failed' : 'was cancelled'}.`;
      else if (status === 'completed') reason = 'The workflow ended without saving a report.';
      else if (age > MAX_RUN_MS) {
        reason = 'The research took longer than 30 minutes and was stopped.';
        await run.cancel().catch(() => undefined);
      }
    }
    if (reason) {
      await closeResearch(row.id, { status: 'failed', error: reason }).catch((error: unknown) => {
        console.error(`Could not close research ${row.id}`, error);
      });
    }
  }
}
