// POST /queues/webhooks: the queue's push consumer. Gigadrive Network sends each
// message here as a signed request; the answer tells the queue what to do next.
//
//   2xx                                  acknowledged, the message is deleted
//   x-gigadrive-queue-action: dead-letter moved to the dead-letter list now
//   anything else                        retried with backoff (5 s doubling to 15 min)

import { verifyQueueSignature } from '@gigadrive/sdk';
import express, { Router, type Request } from 'express';
import { CONSUMER_PATH, MAX_BODY_BYTES, QUEUE_NAME } from './config.js';
import { deliver } from './delivery.js';
import { RELAY_HEADERS } from './queue.js';

export const consumer = Router();

/** Header values must be plain ASCII; the platform keeps the reason on the dead letter. */
const headerSafe = (value: string) => value.replace(/[^\x20-\x7e]/g, '?').slice(0, 500);

async function isSignedByQueue(req: Request, body: Buffer): Promise<boolean> {
  // Injected into every deployed Function. Without it, as on your machine, every delivery is refused.
  const secret = process.env.GIGADRIVE_QUEUE_SIGNING_SECRET;
  const queue = req.get('x-gigadrive-queue-name');
  const messageId = req.get('x-gigadrive-queue-message-id');
  const attempt = Number(req.get('x-gigadrive-queue-attempt'));
  if (!secret || queue !== QUEUE_NAME || !messageId || !Number.isInteger(attempt)) return false;
  return verifyQueueSignature(req.get('x-gigadrive-queue-signature'), { secret, queue, messageId, attempt, body });
}

consumer.post(CONSUMER_PATH, express.raw({ type: () => true, limit: MAX_BODY_BYTES * 2 }), async (req, res) => {
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!(await isSignedByQueue(req, body))) {
    res.status(401).json({ error: 'Invalid queue signature' });
    return;
  }

  const outcome = await deliver({
    id: req.get('x-gigadrive-queue-message-id')!,
    attempt: Number(req.get('x-gigadrive-queue-attempt')),
    source: req.get(RELAY_HEADERS.source) ?? 'unknown',
    eventType: req.get(RELAY_HEADERS.eventType) ?? 'event',
    providerEventId: req.get(RELAY_HEADERS.eventId) ?? null,
    contentType: req.get(RELAY_HEADERS.contentType) ?? 'application/octet-stream',
    receivedAt: req.get(RELAY_HEADERS.receivedAt) ?? new Date().toISOString(),
    body,
  });

  switch (outcome.kind) {
    case 'delivered':
      res.status(200).json({ delivered: true });
      return;
    case 'dead-letter':
      res
        .status(422)
        .set('x-gigadrive-queue-action', 'dead-letter')
        .set('x-gigadrive-queue-error', headerSafe(outcome.error))
        .json({ error: outcome.error });
      return;
    case 'retry':
      // The platform records "HTTP 502" and the start of this body on the message.
      res.status(502).type('text/plain').send(outcome.error);
      return;
  }
});
