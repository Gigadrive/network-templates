import { ApiError, GigadriveClient } from '@gigadrive/sdk';
import { eq, sql } from 'drizzle-orm';
import { FatalError, RetryableError } from 'workflow';

import { db, schema } from '@/db';

import { config } from './config';

let client: GigadriveClient | undefined;

/**
 * The AI Gateway client. The key lives under AI_GATEWAY_CLIENT_ID and AI_GATEWAY_CLIENT_SECRET
 * because names starting with GIGADRIVE_ are reserved: inside a Function they hold the
 * Function's own credential, which can run microVMs and queues but cannot call the AI Gateway.
 */
function gateway(): GigadriveClient {
  const clientId = process.env.AI_GATEWAY_CLIENT_ID?.trim();
  const clientSecret = process.env.AI_GATEWAY_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new FatalError('The AI Gateway key is not set. Add AI_GATEWAY_CLIENT_ID and AI_GATEWAY_CLIENT_SECRET.');
  }
  client ??= new GigadriveClient({ clientId, clientSecret });
  return client;
}

/**
 * Asks the model for a JSON object and charges the tokens it used to the question. Refuses to
 * call the model once the question has spent its reserved budget.
 */
export async function askJson<T>(
  researchId: string,
  system: string,
  user: string,
  maxTokens: number
): Promise<T> {
  const text = await ask(researchId, system, user, maxTokens, true);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`The model did not answer with JSON: ${text.slice(0, 200)}`);
  }
}

export async function ask(
  researchId: string,
  system: string,
  user: string,
  maxTokens: number,
  json = false
): Promise<string> {
  const [row] = await db
    .select({ used: schema.research.tokensUsed, reserved: schema.research.tokensReserved })
    .from(schema.research)
    .where(eq(schema.research.id, researchId));
  if (!row) throw new FatalError(`Research ${researchId} does not exist.`);
  if (row.used >= row.reserved) throw new FatalError('This question has used its whole token budget.');

  try {
    const response = await gateway().aiGateway.chatCompletions({
      model: config.model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      max_tokens: maxTokens,
      temperature: 0.2,
      ...(json ? { response_format: { type: 'json_object' } } : {}),
    });
    const used = response.usage?.total_tokens ?? 0;
    await db
      .update(schema.research)
      .set({ tokensUsed: sql`${schema.research.tokensUsed} + ${used}` })
      .where(eq(schema.research.id, researchId));
    const content = response.choices[0]?.message.content;
    if (typeof content !== 'string' || content.trim() === '') throw new Error('The model returned an empty answer.');
    return content;
  } catch (error) {
    if (error instanceof ApiError) {
      // A rate limit or an outage passes; a wrong key, scope or model does not.
      if (error.status === 429 || error.status >= 500) throw new RetryableError(error.message, { retryAfter: '10s' });
      throw new FatalError(`The AI Gateway refused the request (${error.status}): ${error.message}`);
    }
    throw error;
  }
}

/** Tokens this question may still spend. */
export async function tokensLeft(researchId: string): Promise<number> {
  const [row] = await db
    .select({ used: schema.research.tokensUsed, reserved: schema.research.tokensReserved })
    .from(schema.research)
    .where(eq(schema.research.id, researchId));
  return row ? row.reserved - row.used : 0;
}
