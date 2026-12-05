// POST /hooks/:source: check the provider's signature, queue the event, answer 202.
// Forwarding happens later, in the queue consumer, so a slow destination never
// makes the provider time out and retry.

import { randomUUID } from 'node:crypto';
import { ApiError } from '@gigadrive/sdk';
import express, { Router } from 'express';
import { config, isConfigured, isSource, MAX_BODY_BYTES, SECRET_VARIABLES } from './config.js';
import { recordQueued } from './db.js';
import { deliver } from './delivery.js';
import { SignatureError, verifyWebhook } from './providers.js';
import { RELAY_HEADERS, webhooks } from './queue.js';

export const intake = Router();

intake.post('/hooks/:source', express.raw({ type: () => true, limit: MAX_BODY_BYTES }), async (req, res) => {
  const source = req.params.source;
  if (!isSource(source)) {
    res.status(404).json({ error: `Unknown source "${source}". Use stripe, github or generic.` });
    return;
  }
  const secret = config.secrets[source];
  if (!secret || !isConfigured(source)) {
    // Refusing beats queueing events that nobody can verify or receive.
    res.status(404).json({
      error: `Source "${source}" is not configured. Set ${SECRET_VARIABLES[source]} and add "${source}" to RELAY_DESTINATIONS.`,
    });
    return;
  }

  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (body.length === 0) {
    res.status(400).json({ error: 'The request has no body.' });
    return;
  }

  let event;
  try {
    event = verifyWebhook(source, body, req.headers, secret);
  } catch (error) {
    if (error instanceof SignatureError) {
      res.status(401).json({ error: error.message });
      return;
    }
    throw error;
  }

  const receivedAt = new Date().toISOString();
  const contentType = req.get('content-type') ?? 'application/octet-stream';

  if (!config.onPlatform) {
    // Local development: there is no queue to push the event back to us, so forward it now.
    const id = randomUUID();
    await recordQueued({ id, source, eventType: event.eventType, providerEventId: event.eventId, sizeBytes: body.length, receivedAt });
    res.status(202).json({ id, duplicate: false });
    await deliver({ id, attempt: 1, source, eventType: event.eventType, providerEventId: event.eventId, contentType, receivedAt, body });
    return;
  }

  let sent;
  try {
    sent = await webhooks.send(new Uint8Array(body), {
      // A provider that retries the same event inside the queue's deduplication
      // window gets the first message's ID back, and nothing is queued twice.
      deduplicationKey: event.eventId ? `${source}:${event.eventId}` : undefined,
      headers: {
        [RELAY_HEADERS.source]: source,
        [RELAY_HEADERS.eventType]: event.eventType,
        [RELAY_HEADERS.contentType]: contentType.slice(0, 200),
        [RELAY_HEADERS.receivedAt]: receivedAt,
        ...(event.eventId ? { [RELAY_HEADERS.eventId]: event.eventId } : {}),
      },
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 400) {
      // The body is already capped at 1 MiB, so this is not about size; sending again will not help.
      console.error('The queue refused the event:', error.message);
      res.status(500).json({ error: 'The queue refused the event.' });
      return;
    }
    // A 5xx tells the provider to try again later, which is what we want while the queue is unavailable.
    console.error('Could not queue the event:', error);
    res.status(503).json({ error: 'The event could not be queued. Try again later.' });
    return;
  }

  if (!sent.deduplicated) {
    try {
      await recordQueued({
        id: sent.messageId,
        source,
        eventType: event.eventType,
        providerEventId: event.eventId,
        sizeBytes: body.length,
        receivedAt,
      });
    } catch (error) {
      // The event is safely queued; a missing log row must not make the provider send it again.
      console.error('Could not record the event in the delivery log:', error);
    }
  }

  res.status(202).json({ id: sent.messageId, duplicate: sent.deduplicated });
});
