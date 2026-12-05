// Forwards one event to every destination of its source and decides what the
// queue should do with the message: acknowledge it, retry it, or dead-letter it.

import { config, FORWARD_TIMEOUT_MS, isSource, MAX_ATTEMPTS } from './config.js';
import { deliveredDestinations, recordDelivery, type AttemptRecord } from './db.js';
import { signForward } from './providers.js';

export interface RelayEvent {
  /** The queue message ID; it stays the same on every attempt. */
  id: string;
  attempt: number;
  source: string;
  eventType: string;
  providerEventId: string | null;
  contentType: string;
  receivedAt: string;
  body: Buffer;
}

export type Outcome =
  | { kind: 'delivered' }
  /** Worth trying again later: a 3xx or 5xx, a 408, 409, 425 or 429, a timeout or a network error. */
  | { kind: 'retry'; error: string }
  /** Retrying cannot help, such as a destination answering 400 or 404. */
  | { kind: 'dead-letter'; error: string };

/** 4xx answers that can change on their own, so they are retried like a 5xx. */
const RETRYABLE_CLIENT_ERRORS = new Set([408, 409, 425, 429]);

async function forward(destination: string, event: RelayEvent): Promise<AttemptRecord & { permanent: boolean }> {
  const started = performance.now();
  const base = { eventId: event.id, attempt: event.attempt, destination, at: new Date().toISOString() };
  const headers: Record<string, string> = {
    'content-type': event.contentType,
    'user-agent': 'gigadrive-webhook-relay/1.0',
    // Stable across retries: destinations should use it to ignore repeats.
    'x-relay-event-id': event.id,
    'x-relay-source': event.source,
    'x-relay-event-type': event.eventType,
    'x-relay-attempt': String(event.attempt),
  };
  if (config.relaySigningSecret) headers['x-relay-signature'] = signForward(config.relaySigningSecret, event.body);

  try {
    const response = await fetch(destination, {
      method: 'POST',
      headers,
      body: event.body,
      redirect: 'manual',
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
    });
    await response.body?.cancel();
    const durationMs = Math.round(performance.now() - started);
    const ok = response.status >= 200 && response.status < 300;
    const permanent = response.status >= 400 && response.status < 500 && !RETRYABLE_CLIENT_ERRORS.has(response.status);
    return { ...base, statusCode: response.status, ok, permanent, durationMs, error: ok ? null : `HTTP ${response.status}` };
  } catch (error) {
    const durationMs = Math.round(performance.now() - started);
    const message =
      error instanceof Error && error.name === 'TimeoutError'
        ? `No answer within ${FORWARD_TIMEOUT_MS / 1000} seconds`
        : `Request failed: ${error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error)}`;
    return { ...base, statusCode: null, ok: false, permanent: false, durationMs, error: message };
  }
}

export async function deliver(event: RelayEvent): Promise<Outcome> {
  const destinations = isSource(event.source) ? config.destinations[event.source] : [];
  const record = (status: 'delivered' | 'retrying' | 'dead', lastError: string | null, attempts: AttemptRecord[]) =>
    recordDelivery(
      {
        id: event.id,
        source: event.source,
        eventType: event.eventType,
        providerEventId: event.providerEventId,
        sizeBytes: event.body.length,
        receivedAt: event.receivedAt,
        attempts: event.attempt,
        status,
        lastError,
      },
      attempts
    );

  if (destinations.length === 0) {
    const error = `No destinations are configured for "${event.source}" in RELAY_DESTINATIONS`;
    await record('dead', error, []);
    return { kind: 'dead-letter', error };
  }

  // A retry only goes to the destinations that have not accepted the event yet.
  const done = await deliveredDestinations(event.id);
  const results = await Promise.all(destinations.filter((url) => !done.has(url)).map((url) => forward(url, event)));
  const failed = results.filter((result) => !result.ok);
  const attempts = results.map(({ permanent: _permanent, ...attempt }) => attempt);

  if (failed.length === 0) {
    await record('delivered', null, attempts);
    return { kind: 'delivered' };
  }

  const error = failed
    .map((result) => {
      const url = new URL(result.destination);
      return `${url.host}${url.pathname}: ${result.error}`;
    })
    .join('; ');
  // Give up now only when every failure is permanent. While any destination may
  // still recover, retry; the ones that already accepted the event are skipped.
  if (failed.every((result) => result.permanent)) {
    await record('dead', error, attempts);
    return { kind: 'dead-letter', error };
  }
  // After the last attempt the queue moves the message to its dead letters.
  await record(event.attempt >= MAX_ATTEMPTS ? 'dead' : 'retrying', error, attempts);
  return { kind: 'retry', error };
}
