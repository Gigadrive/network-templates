// The two ways the bot talks back to Slack, both from the queue consumer:
//
//   Web API methods, such as chat.postMessage, with the bot token.
//   A command's response_url, which answers the person privately and needs no token.
//
// Errors are sorted for the queue: a rate limit waits without spending an attempt,
// a network error or a Slack outage is retried with backoff, and an error retrying
// cannot fix (a revoked token, a channel the bot is not in) is dead-lettered.

import { NonRetryableError, RetryLaterError } from '@gigadrive/sdk';
import { config } from './config.js';

const API_BASE = 'https://slack.com/api/';
const TIMEOUT_MS = 10_000;

/** Slack errors worth another attempt. Everything else will fail the same way again. */
const TRANSIENT = new Set(['internal_error', 'fatal_error', 'service_unavailable', 'request_timeout', 'ratelimited']);

export class SlackError extends NonRetryableError {
  constructor(
    readonly method: string,
    readonly code: string
  ) {
    super(`Slack ${method}: ${code}`);
  }
}

export type Block = Record<string, unknown>;

export interface SlackMessage {
  text: string;
  blocks?: Block[];
}

function retryAfter(response: Response): number {
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3600) : 30;
}

/**
 * Calls a Web API method. Write methods take JSON; read methods such as
 * conversations.replies only take form fields, so `form` sends those.
 */
export async function callSlack<T extends Record<string, unknown>>(
  method: string,
  args: Record<string, unknown>,
  { form = false }: { form?: boolean } = {}
): Promise<T> {
  if (!config.botToken) throw new NonRetryableError('SLACK_BOT_TOKEN is not set.');

  const body = form
    ? new URLSearchParams(Object.entries(args).flatMap(([key, value]): [string, string][] => (value === undefined ? [] : [[key, String(value)]])))
    : JSON.stringify(args);
  const response = await fetch(API_BASE + method, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${config.botToken}`,
      'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json; charset=utf-8',
    },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (response.status === 429) throw new RetryLaterError(retryAfter(response), `Slack ${method} is rate limited.`);
  if (!response.ok) throw new Error(`Slack ${method} answered HTTP ${response.status}.`);
  const data = (await response.json()) as { ok?: boolean; error?: string } & T;
  if (!data.ok) {
    const code = data.error ?? 'unknown_error';
    if (TRANSIENT.has(code)) throw new Error(`Slack ${method}: ${code}`);
    throw new SlackError(method, code);
  }
  return data;
}

export async function postMessage(channel: string, message: SlackMessage & { threadTs?: string | null }) {
  return callSlack<{ ts: string; channel: string }>('chat.postMessage', {
    channel,
    text: message.text,
    blocks: message.blocks,
    thread_ts: message.threadTs ?? undefined,
    // Links in answers stay links; no previews cluttering the channel.
    unfurl_links: false,
    unfurl_media: false,
  });
}

/** The messages of a thread, oldest first: the context for an answer. */
export async function threadMessages(channel: string, threadTs: string, limit = 30) {
  const data = await callSlack<{ messages?: { ts?: string; user?: string; bot_id?: string; text?: string }[] }>(
    'conversations.replies',
    { channel, ts: threadTs, limit },
    { form: true }
  );
  return data.messages ?? [];
}

/**
 * Answers through a command's response_url. Only Slack's own hosts are accepted, so
 * a URL in a payload can never make the bot post somewhere else.
 */
export async function respond(
  responseUrl: string,
  message: SlackMessage & { replaceOriginal?: boolean; deleteOriginal?: boolean; inChannel?: boolean }
) {
  const url = new URL(responseUrl);
  if (url.protocol !== 'https:' || !(url.hostname === 'hooks.slack.com' || url.hostname.endsWith('.slack.com'))) {
    throw new NonRetryableError(`Refusing to answer through ${url.hostname}.`);
  }
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      response_type: message.inChannel ? 'in_channel' : 'ephemeral',
      text: message.text,
      blocks: message.blocks,
      replace_original: message.replaceOriginal ?? false,
      delete_original: message.deleteOriginal ?? undefined,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 429) throw new RetryLaterError(retryAfter(response), 'Slack response_url is rate limited.');
  if (response.status >= 500) throw new Error(`Slack response_url answered HTTP ${response.status}.`);
  if (!response.ok) {
    // 404 means the URL expired (30 minutes, five uses); trying again will not change that.
    const text = await response.text();
    let code = text.slice(0, 80);
    try {
      code = (JSON.parse(text) as { error?: string }).error ?? code;
    } catch {
      // Slack answers some errors as plain text.
    }
    throw new SlackError('response_url', `HTTP ${response.status} ${code}`);
  }
}

/** `<!date^...>` renders in each reader's own time zone; the fallback is the team's. */
export function slackDate(instant: Date, fallback: string): string {
  return `<!date^${Math.floor(instant.getTime() / 1000)}^{date_short_pretty} at {time}|${fallback}>`;
}

/** Escapes the three characters Slack's mrkdwn treats as control characters. */
export function escape(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export const section = (text: string): Block => ({ type: 'section', text: { type: 'mrkdwn', text } });

export const context = (text: string): Block => ({ type: 'context', elements: [{ type: 'mrkdwn', text }] });

export function button(text: string, actionId: string, value: string, style?: 'primary' | 'danger'): Block {
  return { type: 'button', text: { type: 'plain_text', text }, action_id: actionId, value, ...(style ? { style } : {}) };
}
