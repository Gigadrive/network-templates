// The two ways the bot talks to Discord: checking the signature on what Discord
// sends, and calling Discord's REST API for anything said after the first answer.

import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import type { APIInteraction, APIUser } from 'discord-api-types/v10';

const API_BASE = 'https://discord.com/api/v10';
const USER_AGENT = 'DiscordBot (https://gigadrive.de/network/templates/discord-bot, 1.0.0)';

/** Discord signs `<timestamp><body>` with Ed25519; a request older than this is refused as a replay. */
const MAX_SIGNATURE_AGE_SECONDS = 5 * 60;

let cachedKey: { hex: string; key: KeyObject } | null = null;

function publicKeyObject(hex: string): KeyObject {
  if (cachedKey?.hex !== hex) {
    // The application's public key is 32 raw bytes in hex; Node reads Ed25519 keys as a JWK.
    const x = Buffer.from(hex, 'hex').toString('base64url');
    cachedKey = { hex, key: createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' }) };
  }
  return cachedKey.key;
}

/** True when `signature` is Discord's Ed25519 signature over `timestamp + body`, made in the last five minutes. */
export function isSignedByDiscord(publicKey: string, signature: string | undefined, timestamp: string | undefined, body: string): boolean {
  if (!signature || !timestamp || !/^[0-9a-f]{128}$/i.test(signature) || !/^\d{1,12}$/.test(timestamp)) return false;
  if (!/^[0-9a-f]{64}$/i.test(publicKey)) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > MAX_SIGNATURE_AGE_SECONDS) return false;
  try {
    return verify(null, Buffer.from(timestamp + body), publicKeyObject(publicKey), Buffer.from(signature, 'hex'));
  } catch {
    return false;
  }
}

/** The person who used a command or pressed a button, in a server or in a direct message. */
export function invoker(interaction: APIInteraction): APIUser {
  const user = interaction.member?.user ?? interaction.user;
  if (!user) throw new Error('The interaction has no user.');
  return user;
}

/** A refusal from Discord's API, with the wait Discord asks for when it is a rate limit. */
export class DiscordApiError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly detail: string,
    readonly retryAfterSeconds: number | null
  ) {
    super(`Discord answered ${status} to ${path}: ${detail}`);
  }
}

interface CallOptions {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  /** A bot token for bot routes. Interaction webhooks are authorized by the token in their path instead. */
  botToken?: string;
}

export async function callDiscord<T = unknown>(path: string, { method, body, botToken }: CallOptions): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      'User-Agent': USER_AGENT,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(botToken ? { Authorization: `Bot ${botToken}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    // Three calls at most per reminder must fit in the queue's 25-second visibility timeout.
    signal: AbortSignal.timeout(7_000),
  });
  if (response.ok) {
    return (response.status === 204 ? undefined : await response.json()) as T;
  }
  const text = await response.text();
  let retryAfter: number | null = null;
  if (response.status === 429) {
    const fromBody = (() => {
      try {
        return Number((JSON.parse(text) as { retry_after?: number }).retry_after);
      } catch {
        return NaN;
      }
    })();
    retryAfter = Number.isFinite(fromBody) ? fromBody : Number(response.headers.get('retry-after') ?? 5);
  }
  // Interaction tokens sit in webhook paths; keep them out of logs and dead letters.
  const safePath = path.replace(/^(\/webhooks\/\d+\/)[^/]+/, '$1<token>');
  throw new DiscordApiError(response.status, `${method} ${safePath}`, text.slice(0, 300), retryAfter);
}

/** Replaces the bot's first answer to an interaction. The token in the path stays valid for 15 minutes. */
export function editOriginalResponse(applicationId: string, interactionToken: string, message: unknown) {
  return callDiscord(`/webhooks/${applicationId}/${interactionToken}/messages/@original`, { method: 'PATCH', body: message });
}

/** Discord renders `<t:unix:style>` in each reader's own time zone and language. */
export const timestamp = (date: Date, style: 'R' | 'f' | 'F' | 't' = 'f') => `<t:${Math.floor(date.getTime() / 1000)}:${style}>`;

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
