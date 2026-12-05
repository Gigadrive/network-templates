// A destination built into the relay, to try it out before your own endpoints exist.
// Point RELAY_DESTINATIONS at https://<your-app>/test-destination/<name>, and add
// ?status=503 or ?status=404 to see a retry or a dead letter.

import express, { Router } from 'express';
import { requireSession } from './auth.js';
import { config, MAX_BODY_BYTES } from './config.js';
import { receipts, recordReceipt } from './db.js';
import { verifyForward } from './providers.js';

export const testDestination = Router();

const NAME = /^[a-z0-9-]{1,40}$/;

testDestination.post('/test-destination/:name', express.raw({ type: () => true, limit: MAX_BODY_BYTES }), async (req, res) => {
  const name = req.params.name;
  const status = Number(req.query.status ?? 200);
  if (!NAME.test(name) || !Number.isInteger(status) || status < 200 || status > 599) {
    res.status(400).json({ error: 'Use /test-destination/<name>, with an optional ?status=200..599.' });
    return;
  }
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const signed = config.relaySigningSecret !== null && verifyForward(config.relaySigningSecret, body, req.get('x-relay-signature') ?? null);
  await recordReceipt({
    name,
    eventId: req.get('x-relay-event-id') ?? null,
    source: req.get('x-relay-source') ?? null,
    status,
    signed,
    sizeBytes: body.length,
  });
  res.status(status).json({ received: true, signatureValid: signed });
});

/** What a test destination received, newest first. */
testDestination.get('/test-destination/:name', requireSession, async (req, res) => {
  res.json({ receipts: await receipts(String(req.params.name)) });
});
