// /ask: a model's answer takes longer than the three seconds Discord waits for a
// reply, so the bot answers "thinking" at once and queues the question. The
// answers queue's consumer asks the AI Gateway and replaces the "thinking"
// message with the answer through the interaction's webhook.

import { ApiError, GigadriveClient, NonRetryableError, RetryLaterError } from '@gigadrive/sdk';
import { type APIChatInputApplicationCommandInteraction, type APIInteractionResponse, InteractionResponseType } from 'discord-api-types/v10';
import { ASK_DAILY_LIMIT, ASK_MAX_TOKENS, config, MESSAGE_MAX_CHARS } from './config.js';
import { takeAskAllowance } from './db.js';
import { DiscordAPIError, describeDiscordError, editOriginalResponse, HTTPError, invoker, RateLimitError, truncate } from './discord.js';
import { privateReply, stringOption } from './options.js';
import { type AnswerJob, queueAnswer } from './queues.js';

/** Discord accepts edits through an interaction token for 15 minutes; leave a margin. */
const TOKEN_LIFETIME_MS = 14 * 60 * 1000;

/** Keep in step with `maxAttempts` of the answers queue in gigadrive.yaml. */
const MAX_ATTEMPTS = 3;

const SYSTEM_PROMPT = [
  'You answer questions in a Discord channel.',
  'Be direct and brief: a few sentences or a short list, under 1,500 characters.',
  'Use Discord markdown (bold, lists, inline code, code blocks). No tables and no headings.',
].join(' ');

let client: GigadriveClient | undefined;

/**
 * The AI Gateway client. The key lives under AI_GATEWAY_CLIENT_ID and AI_GATEWAY_CLIENT_SECRET
 * because names starting with GIGADRIVE_ are reserved: inside a Function they hold the Function's
 * own credential, which can send queue messages but cannot call the AI Gateway.
 */
function gateway(): GigadriveClient {
  client ??= new GigadriveClient({ clientId: config.aiClientId!, clientSecret: config.aiClientSecret! });
  return client;
}

export async function ask(interaction: APIChatInputApplicationCommandInteraction): Promise<APIInteractionResponse> {
  if (!config.aiClientId || !config.aiClientSecret) {
    return privateReply('`/ask` is not set up yet: the bot needs an AI Gateway key in `AI_GATEWAY_CLIENT_ID` and `AI_GATEWAY_CLIENT_SECRET`.');
  }
  const question = stringOption(interaction, 'question');
  if (!question) return privateReply('Ask me something.');

  const user = invoker(interaction);
  if (!(await takeAskAllowance(user.id, ASK_DAILY_LIMIT))) {
    return privateReply(`You have asked ${ASK_DAILY_LIMIT} questions today, the most one person can. Try again tomorrow (UTC).`);
  }

  await queueAnswer(
    {
      applicationId: interaction.application_id,
      interactionToken: interaction.token,
      userId: user.id,
      question,
      askedAt: new Date().toISOString(),
    },
    answer
  );
  // Shows "<bot> is thinking…" in the channel until the consumer edits it.
  return { type: InteractionResponseType.DeferredChannelMessageWithSource };
}

function reply(question: string, text: string) {
  const quoted = `> ${truncate(question, 300).replaceAll('\n', '\n> ')}\n`;
  return { content: truncate(quoted + text, MESSAGE_MAX_CHARS), allowed_mentions: { parse: [] } };
}

/** The consumer: asks the model and puts its answer where "thinking" was. */
export async function answer(job: AnswerJob, meta: { attempt: number } = { attempt: 1 }) {
  if (Date.now() - new Date(job.askedAt).getTime() > TOKEN_LIFETIME_MS) {
    // Discord no longer accepts the edit; nothing left to do.
    console.warn('Dropped an /ask answer whose interaction token has expired.');
    return;
  }

  let text: string;
  try {
    const completion = await gateway().aiGateway.chatCompletions(
      {
        model: config.askModel,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: job.question },
        ],
        max_tokens: ASK_MAX_TOKENS,
      },
      // Lets the gateway's request logs tell your users apart.
      { headers: { 'X-Gigadrive-End-User-Id': `discord:${job.userId}` } }
    );
    const content = completion.choices[0]?.message.content;
    text = typeof content === 'string' && content.trim() ? content.trim() : 'The model returned an empty answer.';
  } catch (error) {
    const transient = !(error instanceof ApiError) || error.status === 429 || error.status >= 500;
    if (transient && meta.attempt < MAX_ATTEMPTS) throw error; // the queue tries again in a few seconds
    console.error('The AI Gateway did not answer:', error);
    text = error instanceof ApiError && error.status === 401 ? 'I could not answer: the AI Gateway key was refused.' : 'I could not answer that right now. Try again in a moment.';
  }

  try {
    await editOriginalResponse(job.applicationId, job.interactionToken, reply(job.question, text));
  } catch (error) {
    if (error instanceof RateLimitError) throw new RetryLaterError(Math.max(1, Math.ceil(error.retryAfter / 1000)));
    // A refused edit (an expired token, a deleted message) stays refused, so do not retry it.
    if (error instanceof DiscordAPIError && error.status >= 400 && error.status < 500) {
      throw new NonRetryableError(describeDiscordError(error));
    }
    // The error's URL holds the interaction token, so only its description travels on.
    throw error instanceof HTTPError || error instanceof DiscordAPIError ? new Error(describeDiscordError(error)) : error;
  }
}
