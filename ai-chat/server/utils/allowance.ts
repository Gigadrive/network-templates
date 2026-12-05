import { and, eq, sql } from 'drizzle-orm';

import { db, schema } from '../db';
import { monthlyTokenAllowance } from './config';

export interface Allowance {
  used: number;
  limit: number;
  month: string;
  resetsAt: string;
}

/** The current calendar month in UTC, such as `2026-12`. */
export function currentMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export async function getAllowance(userId: number): Promise<Allowance> {
  const now = new Date();
  const month = currentMonth(now);
  const [row] = await db
    .select({ tokens: schema.usage.tokens })
    .from(schema.usage)
    .where(and(eq(schema.usage.userId, userId), eq(schema.usage.month, month)));
  const resetsAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
  return { used: row?.tokens ?? 0, limit: monthlyTokenAllowance(), month, resetsAt };
}

/**
 * Adds `tokens` to this month's count only if the total stays within the allowance, in one
 * statement, so parallel requests from one user cannot all slip under the cap. Returns false
 * when the reservation does not fit.
 */
export async function reserveTokens(userId: number, month: string, tokens: number, limit: number): Promise<boolean> {
  await db.insert(schema.usage).values({ userId, month, tokens: 0, requests: 0 }).onConflictDoNothing();
  const updated = await db
    .update(schema.usage)
    .set({ tokens: sql`${schema.usage.tokens} + ${tokens}`, requests: sql`${schema.usage.requests} + 1` })
    .where(
      and(
        eq(schema.usage.userId, userId),
        eq(schema.usage.month, month),
        sql`${schema.usage.tokens} + ${tokens} <= ${limit}`
      )
    )
    .returning({ tokens: schema.usage.tokens });
  return updated.length > 0;
}

/** Replaces a reservation with what the request actually used (0 releases it). */
export async function settleTokens(userId: number, month: string, reserved: number, used: number): Promise<void> {
  const delta = used - reserved;
  await db
    .update(schema.usage)
    .set({
      tokens: sql`max(0, ${schema.usage.tokens} + ${delta})`,
      requests: used > 0 ? schema.usage.requests : sql`max(0, ${schema.usage.requests} - 1)`,
    })
    .where(and(eq(schema.usage.userId, userId), eq(schema.usage.month, month)));
}
