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

export async function recordUsage(userId: number, tokens: number): Promise<void> {
  await db
    .insert(schema.usage)
    .values({ userId, month: currentMonth(), tokens, requests: 1 })
    .onConflictDoUpdate({
      target: [schema.usage.userId, schema.usage.month],
      set: { tokens: sql`${schema.usage.tokens} + ${tokens}`, requests: sql`${schema.usage.requests} + 1` },
    });
}
