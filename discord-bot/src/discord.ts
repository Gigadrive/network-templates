// The two ways the bot talks to Discord: checking the signature on what Discord
// sends, and calling Discord's REST API through discord.js for anything said after
// the first answer.

import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { API, type EditInteractionResponseOptions } from '@discordjs/core/http-only';
import { DiscordAPIError, HTTPError, RateLimitError, REST } from '@discordjs/rest';
import type { APIInteraction, APIUser } from 'discord-api-types/v10';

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

let botApi: API | undefined;
let webhookApi: API | undefined;

function client(token?: string): API {
  const rest = new REST({
    version: '10',
    userAgentAppendix: 'gigadrive.de/network/templates/discord-bot',
    // A queue consumer must answer inside the queue's 25-second visibility timeout, so a rate
    // limit is not waited out here: it is thrown, and the consumer asks the queue to retry later.
    rejectOnRateLimit: () => true,
    timeout: 7_000,
    retries: 1,
  });
  return new API(token ? rest.setToken(token) : rest);
}

/**
 * Discord's REST API through discord.js (`@discordjs/core`): typed routes, Discord's own
 * rate-limit buckets, and errors that carry Discord's status and code.
 */
export function discordApi(botToken: string): API {
  botApi ??= client(botToken);
  return botApi;
}

/** Replaces the bot's first answer to an interaction. The interaction's token authorizes it for 15 minutes; no bot token is needed. */
export function editOriginalResponse(applicationId: string, interactionToken: string, message: EditInteractionResponseOptions) {
  webhookApi ??= client();
  return webhookApi.interactions.editReply(applicationId, interactionToken, message);
}

/** A failure from Discord, without the request URL: interaction tokens sit in webhook paths and must stay out of logs and dead letters. */
export function describeDiscordError(error: DiscordAPIError | HTTPError | RateLimitError): string {
  if (error instanceof RateLimitError) return `Discord rate-limited ${error.method} ${error.route}`;
  return `Discord answered ${error.status} to ${error.method}: ${error.message}`;
}

export { DiscordAPIError, HTTPError, RateLimitError };

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
