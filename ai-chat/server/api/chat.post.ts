import { randomUUID } from 'node:crypto';

import { ApiError, AuthenticationError, type ChatCompletionChunk, type ChatCompletionMessage } from '@gigadrive/sdk';
import { and, desc, eq } from 'drizzle-orm';

import { db, schema } from '../db';
import { getAllowance, recordUsage } from '../utils/allowance';
import { requireUser } from '../utils/auth';
import { availableModels } from '../utils/config';
import { gateway } from '../utils/gateway';

const MAX_MESSAGE_CHARS = 8000;
const HISTORY_MESSAGES = 20;
const MAX_ANSWER_TOKENS = 2048;
// Ends the answer from our side shortly before gigadrive.yaml's max_duration of 300 seconds,
// so the client gets a clear message instead of a stream that stops mid-sentence.
const STREAM_DEADLINE_MS = 280_000;
const SYSTEM_PROMPT = 'You are a helpful assistant in a team chat app. Be concise. Use Markdown where it helps.';

/**
 * Sends one message and streams the answer back as newline-delimited JSON:
 * `start`, then `delta` events with text, then `done` (or `error`) with the new allowance.
 */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event);
  const body = await readBody<unknown>(event);
  const { message, model, conversationId } = (typeof body === 'object' && body !== null ? body : {}) as Record<
    string,
    unknown
  >;

  const text = typeof message === 'string' ? message.trim() : '';
  if (text.length === 0 || text.length > MAX_MESSAGE_CHARS) {
    throw createError({ statusCode: 400, statusMessage: `Write a message of 1 to ${MAX_MESSAGE_CHARS} characters.` });
  }
  const { models } = availableModels();
  if (typeof model !== 'string' || !models.includes(model)) {
    throw createError({ statusCode: 400, statusMessage: 'Pick one of the models this app offers.' });
  }
  if (conversationId !== undefined && typeof conversationId !== 'string') {
    throw createError({ statusCode: 400, statusMessage: 'conversationId must be a string.' });
  }

  const client = gateway();
  if (!client) {
    throw createError({
      statusCode: 503,
      statusMessage: 'The AI Gateway key is not set yet. Add AI_GATEWAY_CLIENT_ID and AI_GATEWAY_CLIENT_SECRET.',
    });
  }

  // The per-user cap. The gateway's own budget caps the whole app; it cannot tell chat users apart.
  const allowance = await getAllowance(user.id);
  const remaining = allowance.limit - allowance.used;
  if (remaining <= 0) {
    const resets = new Date(allowance.resetsAt).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    });
    throw createError({
      statusCode: 429,
      statusMessage: `You have used your ${allowance.limit.toLocaleString('en-US')} tokens for this month. Your allowance resets on ${resets}.`,
    });
  }

  let history: ChatCompletionMessage[] = [];
  if (conversationId) {
    const [conversation] = await db
      .select({ id: schema.conversations.id })
      .from(schema.conversations)
      .where(and(eq(schema.conversations.id, conversationId), eq(schema.conversations.userId, user.id)))
      .limit(1);
    if (!conversation) throw createError({ statusCode: 404, statusMessage: 'Conversation not found.' });
    const recent = await db
      .select({ role: schema.messages.role, content: schema.messages.content })
      .from(schema.messages)
      .where(eq(schema.messages.conversationId, conversationId))
      .orderBy(desc(schema.messages.id))
      .limit(HISTORY_MESSAGES);
    history = recent.reverse();
  }

  const prompt: ChatCompletionMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    ...history,
    { role: 'user', content: text },
  ];
  // Stop reading from the gateway when the browser goes away. The gateway then records the
  // request as cancelled, and the tokens generated so far still count below.
  let clientGone = false;
  event.node.res.on('close', () => {
    if (!event.node.res.writableFinished) clientGone = true;
  });

  const stream = client.aiGateway.chatCompletionsStream({
    model,
    messages: prompt,
    max_tokens: Math.min(MAX_ANSWER_TOKENS, remaining),
    stream_options: { include_usage: true },
    // Shows up as callerEndUserId in the gateway's request logs.
    user: `chat-user-${user.id}`,
  });

  // Wait for the first chunk before answering, so a refused request (an exhausted budget, an
  // unknown model, an expired key) becomes a real HTTP error rather than a broken stream.
  let first: IteratorResult<ChatCompletionChunk>;
  try {
    first = await stream.next();
  } catch (error) {
    const failure = describeGatewayError(error, model);
    console.error('AI Gateway refused the request:', error);
    throw createError({ statusCode: failure.status, statusMessage: failure.message });
  }

  const now = new Date();
  const id = conversationId ?? randomUUID();
  const title = text.length > 60 ? `${text.slice(0, 57).trimEnd()}...` : text;
  if (conversationId) {
    await db
      .update(schema.conversations)
      .set({ model, updatedAt: now })
      .where(eq(schema.conversations.id, conversationId));
  } else {
    await db.insert(schema.conversations).values({ id, userId: user.id, title, model, createdAt: now, updatedAt: now });
  }
  await db.insert(schema.messages).values({ conversationId: id, role: 'user', content: text, createdAt: now });

  setResponseHeader(event, 'content-type', 'application/x-ndjson; charset=utf-8');
  setResponseHeader(event, 'cache-control', 'no-store');

  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        if (!clientGone) controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
      };
      send({ type: 'start', conversationId: id, title: conversationId ? undefined : title });

      let answer = '';
      let reportedTokens: number | undefined;
      let failure: string | undefined;
      const startedAt = Date.now();
      try {
        let result = first;
        while (!result.done) {
          const delta = result.value.choices[0]?.delta.content;
          if (delta) {
            answer += delta;
            send({ type: 'delta', text: delta });
          }
          reportedTokens = readUsage(result.value) ?? reportedTokens;
          if (clientGone) break;
          if (Date.now() - startedAt > STREAM_DEADLINE_MS) {
            failure = 'The answer took too long and was cut off.';
            break;
          }
          result = await stream.next();
        }
      } catch (error) {
        failure = describeGatewayError(error, model).message;
        console.error('AI Gateway stream failed:', error);
      } finally {
        await stream.return(undefined).catch(() => undefined);
      }

      // Count what the gateway reported. Without a usage chunk (a cancelled or failed stream),
      // estimate about four characters per token, so stopping early never skips the cap.
      const tokens = reportedTokens ?? (answer ? estimateTokens(prompt, answer) : 0);
      try {
        if (answer) {
          await db
            .insert(schema.messages)
            .values({ conversationId: id, role: 'assistant', content: answer, model, tokens, createdAt: new Date() });
        }
        if (tokens > 0) await recordUsage(user.id, tokens);
      } catch (error) {
        console.error('Could not save the answer:', error);
        failure ??= 'The answer could not be saved.';
      }

      if (!clientGone) {
        const updated = await getAllowance(user.id);
        send(failure ? { type: 'error', message: failure, allowance: updated } : { type: 'done', tokens, allowance: updated });
        controller.close();
      }
    },
  });
});

function readUsage(chunk: ChatCompletionChunk): number | undefined {
  const usage = chunk.usage;
  if (typeof usage !== 'object' || usage === null) return undefined;
  const { total_tokens, prompt_tokens, completion_tokens } = usage as Record<string, unknown>;
  if (typeof total_tokens === 'number') return total_tokens;
  if (typeof prompt_tokens === 'number' && typeof completion_tokens === 'number') {
    return prompt_tokens + completion_tokens;
  }
  return undefined;
}

function estimateTokens(prompt: ChatCompletionMessage[], answer: string): number {
  const promptChars = prompt.reduce((sum, entry) => sum + (typeof entry.content === 'string' ? entry.content.length : 0), 0);
  return Math.ceil((promptChars + answer.length) / 4);
}

function describeGatewayError(error: unknown, model: string): { status: number; message: string } {
  if (error instanceof AuthenticationError) {
    return {
      status: 502,
      message: 'The app could not sign in to the AI Gateway. Its API key may have expired or been deleted.',
    };
  }
  if (error instanceof ApiError) {
    if (error.code === 'billing_cap_reached') {
      return { status: 503, message: 'The organization running this app has reached its monthly spend cap.' };
    }
    if (error.code?.startsWith('budget_')) {
      return { status: 503, message: 'This app has used its AI Gateway budget for now. Ask the owner to raise it.' };
    }
    if (error.code === 'model_not_found') {
      return { status: 502, message: `The AI Gateway does not know the model ${model}.` };
    }
    if (error.status === 401 || error.status === 403) {
      return { status: 502, message: 'The AI Gateway rejected the app\'s API key. It may have expired or lack the chat scope.' };
    }
    return { status: 502, message: `The AI Gateway could not answer: ${error.message}` };
  }
  return { status: 502, message: 'The AI Gateway could not be reached. Try again in a moment.' };
}
