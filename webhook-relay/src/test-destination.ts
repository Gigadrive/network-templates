// A destination built into the relay, to try it out before your own endpoints exist.
// Point RELAY_DESTINATIONS at {self}/test-destination/<name>, and add ?status=503 or
// ?status=404 to see a retry or a dead letter. It answers only requests the relay
// signed, so it needs RELAY_SIGNING_SECRET and nobody else can write to it.

import express, { Router } from 'express';
import { requireSession } from './auth.js';
import { config, MAX_BODY_BYTES } from './config.js';
import { receipts, recordReceipt } from './db.js';
import { verifyForward } from './providers.js';

export const testDestination = Router();

const NAME = /^[a-z0-9-]{1,40}$/;

testDestination.post('/test-destination/:name', express.raw({ type: () => true, limit: MAX_BODY_BYTES }), async (req, res) => {
  const name = String(req.params.name);
  const status = Number(req.query.status ?? 200);
  if (!NAME.test(name) || !Number.isInteger(status) || status < 200 || status > 599) {
    res.status(400).json({ error: 'Use /test-destination/<name>, with an optional ?status=200..599.' });
    return;
  }
  if (!config.relaySigningSecret) {
    res.status(404).json({ error: 'The test destination is off. Set RELAY_SIGNING_SECRET to turn it on.' });
    return;
  }
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifyForward(config.relaySigningSecret, body, req.get('x-relay-signature') ?? null)) {
    res.status(401).json({ error: 'Only requests signed by this relay are accepted.' });
    return;
  }
  await recordReceipt({
    name,
    eventId: req.get('x-relay-event-id') ?? null,
    source: req.get('x-relay-source') ?? null,
    status,
    signed: true,
    sizeBytes: body.length,
  });
  res.status(status).json({ received: true });
});

/** What a test destination received, newest first. */
testDestination.get('/test-destination/:name', requireSession, async (req, res) => {
  res.json({ receipts: await receipts(String(req.params.name)) });
});
