import { eq, sql } from 'drizzle-orm';

import { db, schema } from '@/db';

import { config } from './config';

/** The current UTC day, such as `2026-12-05`. */
export function today(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export async function getUsage(): Promise<{ runs: number; tokens: number }> {
  const [row] = await db.select().from(schema.dailyUsage).where(eq(schema.dailyUsage.day, today()));
  return { runs: row?.runs ?? 0, tokens: row?.tokens ?? 0 };
}

/**
 * Counts one more question and reserves its whole token budget, in one statement that only
 * succeeds while both stay within the daily caps, so parallel requests cannot all slip under.
 */
export async function reserveRun(day: string): Promise<boolean> {
  await db.insert(schema.dailyUsage).values({ day }).onConflictDoNothing();
  const updated = await db
    .update(schema.dailyUsage)
    .set({
      runs: sql`${schema.dailyUsage.runs} + 1`,
      tokens: sql`${schema.dailyUsage.tokens} + ${config.tokensPerRun}`,
    })
    .where(
      sql`${schema.dailyUsage.day} = ${day}
        AND ${schema.dailyUsage.runs} + 1 <= ${config.runsPerDay}
        AND ${schema.dailyUsage.tokens} + ${config.tokensPerRun} <= ${config.tokensPerDay}`
    )
    .returning({ runs: schema.dailyUsage.runs });
  return updated.length > 0;
}

/** Replaces a question's reservation with the tokens it really used. */
export async function settleTokens(day: string, reserved: number, used: number): Promise<void> {
  await db
    .update(schema.dailyUsage)
    .set({ tokens: sql`max(0, ${schema.dailyUsage.tokens} - ${reserved - used})` })
    .where(eq(schema.dailyUsage.day, day));
}
