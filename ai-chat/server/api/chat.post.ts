import { randomUUID } from 'node:crypto';

import { ApiError, AuthenticationError, type ChatCompletionChunk, type ChatCompletionMessage } from '@gigadrive/sdk';
import { and, desc, eq } from 'drizzle-orm';

import { db, schema } from '../db';
import { getAllowance, reserveTokens, settleTokens } from '../utils/allowance';
import { requireUser } from '../utils/auth';
import { availableModels } from '../utils/config';
import { gateway, withAbortSignal } from '../utils/gateway';

const MAX_MESSAGE_CHARS = 8000;
const HISTORY_MESSAGES = 20;
const MAX_ANSWER_TOKENS = 2048;
// Below this many tokens left, an answer would be cut off almost at once, so the request is refused.
const MIN_ANSWER_TOKENS = 64;
// Ends the request from our side, counted from its start, shortly before gigadrive.yaml's
// max_duration of 300 seconds, so the client gets a clear message instead of a stream that stops
// mid-sentence.
const STREAM_DEADLINE_MS = 280_000;
const SYSTEM_PROMPT = 'You are a helpful assistant in a team chat app. Be concise. Use Markdown where it helps.';

/**
 * Sends one message and streams the answer back as newline-delimited JSON:
 * `start`, then `delta` events with text, then `done` (or `error`) with the new allowance.
 */
export default defineEventHandler(async (event) => {
  const startedAt = Date.now();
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

  // The per-user cap. The gateway's own budget caps the whole app; it cannot tell chat users
  // apart. Before calling the model, reserve the prompt plus the longest answer allowed, in one
  // statement that fails when the month's total would pass the allowance. Parallel requests
  // from one user therefore cannot pass the cap together.
  const promptTokens = estimatePromptTokens(prompt);
  const allowance = await getAllowance(user.id);
  const maxTokens = Math.min(MAX_ANSWER_TOKENS, allowance.limit - allowance.used - promptTokens);
  const reserved = promptTokens + maxTokens;
  if (maxTokens < MIN_ANSWER_TOKENS || !(await reserveTokens(user.id, allowance.month, reserved, allowance.limit))) {
    const resets = new Date(allowance.resetsAt).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    });
    throw createError({
      statusCode: 429,
      statusMessage:
        allowance.used >= allowance.limit
          ? `You have used your ${allowance.limit.toLocaleString('en-US')} tokens for this month. Your allowance resets on ${resets}.`
          : `Not enough of your monthly allowance is left for this message. Start a new conversation for a shorter prompt, or wait until ${resets}.`,
    });
  }

  let settled = false;
  const settle = async (used: number) => {
    if (settled) return;
    settled = true;
    clearTimeout(deadline);
    try {
      await settleTokens(user.id, allowance.month, reserved, used);
    } catch (error) {
      console.error('Could not settle the token reservation:', error);
    }
  };

  // One abort signal ends the gateway request: when the deadline passes, counted from the start
  // of this request, or when the browser goes away.
  const abort = new AbortController();
  let timedOut = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    abort.abort();
  }, STREAM_DEADLINE_MS - (Date.now() - startedAt));
  let clientGone = false;
  event.node.res.on('close', () => {
    if (!event.node.res.writableFinished) {
      clientGone = true;
      abort.abort();
    }
  });

  const stream = withAbortSignal(abort.signal, () =>
    client.aiGateway.chatCompletionsStream({
      model,
      messages: prompt,
      max_tokens: maxTokens,
      stream_options: { include_usage: true },
      // Shows up as callerEndUserId in the gateway's request logs.
      user: `chat-user-${user.id}`,
    })
  );

  // Wait for the first chunk before answering, so a refused request (an exhausted budget, an
  // unknown model, an expired key) becomes a real HTTP error rather than a broken stream.
  let first: IteratorResult<ChatCompletionChunk>;
  try {
    first = await withAbortSignal(abort.signal, () => stream.next());
  } catch (error) {
    // A refusal costs nothing. An abort may come after the provider has read the prompt, and the
    // gateway bills a cancelled request for what it used, so count the prompt then.
    await settle(abort.signal.aborted ? promptTokens : 0);
    if (timedOut) throw createError({ statusCode: 504, statusMessage: 'The model took too long to start answering.' });
    const failure = describeGatewayError(error, model);
    if (!clientGone) console.error('AI Gateway refused the request:', error);
    throw createError({ statusCode: failure.status, statusMessage: failure.message });
  }

  const now = new Date();
  const id = conversationId ?? randomUUID();
  const title = text.length > 60 ? `${text.slice(0, 57).trimEnd()}...` : text;
  try {
    if (conversationId) {
      await db
        .update(schema.conversations)
        .set({ model, updatedAt: now })
        .where(eq(schema.conversations.id, conversationId));
    } else {
      await db
        .insert(schema.conversations)
        .values({ id, userId: user.id, title, model, createdAt: now, updatedAt: now });
    }
    await db.insert(schema.messages).values({ conversationId: id, role: 'user', content: text, createdAt: now });
  } catch (error) {
    abort.abort();
    await stream.return(undefined).catch(() => undefined);
    await settle(promptTokens);
    throw error;
  }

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
      try {
        let result = first;
        while (!result.done) {
          const delta = result.value.choices[0]?.delta.content;
          if (delta) {
            answer += delta;
            send({ type: 'delta', text: delta });
          }
          reportedTokens = readUsage(result.value) ?? reportedTokens;
          result = await stream.next();
        }
      } catch (error) {
        if (timedOut) failure = 'The answer took too long and was cut off.';
        else if (!clientGone) {
          failure = describeGatewayError(error, model).message;
          console.error('AI Gateway stream failed:', error);
        }
      } finally {
        await stream.return(undefined).catch(() => undefined);
      }

      // Count what the gateway reported. Without a usage chunk (a cancelled or failed stream),
      // estimate the prompt and the text received, so stopping early never skips the cap.
      const tokens = reportedTokens ?? promptTokens + estimateTextTokens(answer);
      try {
        if (answer) {
          await db
            .insert(schema.messages)
            .values({ conversationId: id, role: 'assistant', content: answer, model, tokens, createdAt: new Date() });
        }
      } catch (error) {
        console.error('Could not save the answer:', error);
        failure ??= 'The answer could not be saved.';
      }
      await settle(tokens);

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

// About three characters per token, rounded up, plus a few tokens of framing per message. This
// errs high for English, so a reservation rarely falls short of what the gateway reports.
function estimateTextTokens(text: string): number {
  return Math.ceil(text.length / 3);
}

function estimatePromptTokens(prompt: ChatCompletionMessage[]): number {
  return prompt.reduce((sum, entry) => sum + 4 + estimateTextTokens(typeof entry.content === 'string' ? entry.content : ''), 0);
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
