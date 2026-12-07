// Answers through the Gigadrive Network AI Gateway. The key lives under
// AI_GATEWAY_CLIENT_ID and AI_GATEWAY_CLIENT_SECRET because names starting with
// GIGADRIVE_ are reserved: inside a Function they hold the Function's own
// credential, which cannot call the AI Gateway.

import { ApiError, AuthenticationError, GigadriveClient, NonRetryableError, RetryLaterError, type ChatCompletionMessage } from '@gigadrive/sdk';
import { config } from './config.js';

let client: GigadriveClient | undefined;

export const aiEnabled = () => Boolean(config.aiClientId && config.aiClientSecret);

function gateway(): GigadriveClient {
  // The SDK swaps the key for a short-lived token and renews it, so one client serves the Function.
  client ??= new GigadriveClient({ clientId: config.aiClientId!, clientSecret: config.aiClientSecret! });
  return client;
}

/** One completion. Errors are sorted for the queue the same way Slack's are. */
export async function complete(messages: ChatCompletionMessage[], { maxTokens = 700, user }: { maxTokens?: number; user?: string } = {}) {
  try {
    const completion = await gateway().aiGateway.chatCompletions({
      model: config.aiModel,
      messages,
      max_tokens: maxTokens,
      // Shows up as the end user in the gateway's request logs.
      user,
    });
    const content = completion.choices[0]?.message.content;
    return typeof content === 'string' ? content.trim() : '';
  } catch (error) {
    if (error instanceof AuthenticationError) {
      throw new NonRetryableError('The AI Gateway key was refused. It may have expired; create a new one.');
    }
    if (error instanceof ApiError) {
      if (error.status === 429) throw new RetryLaterError('1m', `AI Gateway: ${error.code ?? 'rate limited'}`);
      if (error.status >= 500) throw error;
      // A budget, a spend cap, an unknown model or a missing scope: retrying will not help.
      throw new NonRetryableError(`AI Gateway: ${error.code ?? error.message}`);
    }
    throw error;
  }
}

/** Slack's mrkdwn is not Markdown, so the model is told which formatting works. */
export const SLACK_FORMAT =
  'Format for Slack: *bold* with single asterisks, _italic_, `code`, ``` for code blocks, "• " for bullets, no headings, no tables. Keep it short.';
