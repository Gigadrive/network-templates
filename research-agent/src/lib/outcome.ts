import { and, eq, notInArray } from 'drizzle-orm';

import { db, schema } from '@/db';

import { stopSandboxes } from './sandbox';
import { settleTokens, today } from './usage';

/**
 * Ends a question: stops its microVMs, records the outcome, and replaces its token reservation
 * with what it really used. The status check makes a second call (a retried step, or the clean-up
 * of a run that died) change nothing. Returns the tokens the question used.
 */
export async function closeResearch(
  researchId: string,
  outcome: { status: 'done'; report: string; sources: string } | { status: 'failed'; error: string }
): Promise<number> {
  await stopSandboxes(researchId);
  const values = outcome.status === 'failed' ? { ...outcome, error: outcome.error.slice(0, 1_000) } : outcome;
  const [row] = await db
    .update(schema.research)
    .set({ ...values, finishedAt: Date.now() })
    .where(and(eq(schema.research.id, researchId), notInArray(schema.research.status, ['done', 'failed'])))
    .returning();
  if (row) await settleTokens(today(new Date(row.createdAt)), row.tokensReserved, row.tokensUsed);
  const [current] = await db
    .select({ tokensUsed: schema.research.tokensUsed })
    .from(schema.research)
    .where(eq(schema.research.id, researchId));
  return current?.tokensUsed ?? 0;
}
