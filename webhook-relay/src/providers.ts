// Signature checks for each source. Nothing is queued until one of these passes.

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import type { Source } from './config.js';

/** What the relay learns about an event once its signature checks out. */
export interface VerifiedEvent {
  /** The provider's own ID for the event or delivery, used as the deduplication key. */
  eventId: string | null;
  /** A short label for the dashboard, such as `invoice.paid` or `push`. */
  eventType: string;
}

export class SignatureError extends Error {}

/** A signed timestamp more than five minutes away from our clock is refused, so a captured request cannot be replayed later. */
const TOLERANCE_SECONDS = 5 * 60;

function header(headers: IncomingHttpHeaders, name: string): string | null {
  const value = headers[name];
  return (Array.isArray(value) ? value[0] : value) ?? null;
}

function hmacSha256(secret: string, ...parts: (string | Buffer)[]): Buffer {
  const hmac = createHmac('sha256', secret);
  for (const part of parts) hmac.update(part);
  return hmac.digest();
}

function matchesHex(expected: Buffer, candidate: string): boolean {
  if (!/^[0-9a-f]+$/i.test(candidate)) return false;
  const given = Buffer.from(candidate, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function checkTimestamp(value: string | undefined | null): string {
  if (!value || !/^\d+$/.test(value)) throw new SignatureError('The signature has no valid timestamp.');
  if (Math.abs(Date.now() / 1000 - Number(value)) > TOLERANCE_SECONDS) {
    throw new SignatureError('The signature timestamp is more than five minutes off.');
  }
  return value;
}

function parseJson(body: Buffer): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(body.toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Stripe: `Stripe-Signature: t=<seconds>,v1=<hex>`, an HMAC-SHA256 of `<t>.<body>`.
 * https://docs.stripe.com/webhooks#verify-manually
 */
function verifyStripe(body: Buffer, headers: IncomingHttpHeaders, secret: string): VerifiedEvent {
  const fields = (header(headers, 'stripe-signature') ?? '').split(',').map((part) => part.trim().split('='));
  const timestamp = checkTimestamp(fields.find(([key]) => key === 't')?.[1]);
  const expected = hmacSha256(secret, `${timestamp}.`, body);
  const signatures = fields.filter(([key]) => key === 'v1').map(([, value]) => value ?? '');
  if (!signatures.some((signature) => matchesHex(expected, signature))) {
    throw new SignatureError('The Stripe-Signature header does not match.');
  }
  const event = parseJson(body);
  return { eventId: text(event?.id), eventType: text(event?.type) ?? 'event' };
}

/**
 * GitHub: `X-Hub-Signature-256: sha256=<hex>`, an HMAC-SHA256 of the body.
 * https://docs.github.com/webhooks/using-webhooks/validating-webhook-deliveries
 */
function verifyGitHub(body: Buffer, headers: IncomingHttpHeaders, secret: string): VerifiedEvent {
  const signature = header(headers, 'x-hub-signature-256') ?? '';
  if (!signature.startsWith('sha256=') || !matchesHex(hmacSha256(secret, body), signature.slice(7))) {
    throw new SignatureError('The X-Hub-Signature-256 header does not match.');
  }
  const event = header(headers, 'x-github-event') ?? 'event';
  const action = text(parseJson(body)?.action);
  return { eventId: header(headers, 'x-github-delivery'), eventType: action ? `${event}.${action}` : event };
}

/**
 * Any other service you control: `X-Webhook-Id: <unique id>`, `X-Webhook-Timestamp: <seconds>`
 * and `X-Webhook-Signature: sha256=<hex>`, an HMAC-SHA256 of `<timestamp>.<id>.<body>`. The ID is
 * signed so a replay cannot pass deduplication with a new one. `X-Webhook-Event` is an optional label.
 */
function verifyGeneric(body: Buffer, headers: IncomingHttpHeaders, secret: string): VerifiedEvent {
  const id = header(headers, 'x-webhook-id') ?? '';
  if (!/^[\x21-\x7e]{1,200}$/.test(id)) throw new SignatureError('X-Webhook-Id must be 1 to 200 printable characters.');
  const timestamp = checkTimestamp(header(headers, 'x-webhook-timestamp'));
  const signature = header(headers, 'x-webhook-signature') ?? '';
  if (!signature.startsWith('sha256=') || !matchesHex(hmacSha256(secret, `${timestamp}.${id}.`, body), signature.slice(7))) {
    throw new SignatureError('The X-Webhook-Signature header does not match.');
  }
  return { eventId: id, eventType: header(headers, 'x-webhook-event') ?? 'event' };
}

const verifiers: Record<Source, (body: Buffer, headers: IncomingHttpHeaders, secret: string) => VerifiedEvent> = {
  stripe: verifyStripe,
  github: verifyGitHub,
  generic: verifyGeneric,
};

/** Throws {@link SignatureError} unless the request was signed with `secret`. */
export function verifyWebhook(source: Source, body: Buffer, headers: IncomingHttpHeaders, secret: string): VerifiedEvent {
  const event = verifiers[source](body, headers, secret);
  // Both values travel as message headers, which hold at most 1,024 printable
  // characters, and the deduplication key is capped at 256.
  const eventId = event.eventId?.replace(/[^\x21-\x7e]/g, '') || null;
  return {
    eventId: eventId && eventId.length <= 200 ? eventId : null,
    eventType: event.eventType.replace(/[^\x20-\x7e]/g, '').slice(0, 200) || 'event',
  };
}

/** Signs a forwarded request so a destination can tell it came from this relay. */
export function signForward(secret: string, body: Buffer): string {
  const timestamp = Math.floor(Date.now() / 1000);
  return `t=${timestamp},v1=${hmacSha256(secret, `${timestamp}.`, body).toString('hex')}`;
}

/** Checks a signature made by {@link signForward}; the built-in test destination uses it. */
export function verifyForward(secret: string, body: Buffer, value: string | null): boolean {
  const fields = Object.fromEntries((value ?? '').split(',').map((part) => part.split('=') as [string, string]));
  try {
    const timestamp = checkTimestamp(fields.t);
    return matchesHex(hmacSha256(secret, `${timestamp}.`, body), fields.v1 ?? '');
  } catch {
    return false;
  }
}
