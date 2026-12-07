// Checks that a request really comes from Slack: an HMAC-SHA256 of
// `v0:<timestamp>:<raw body>`, keyed with the app's signing secret, compared in
// constant time, and a timestamp no more than five minutes from our clock.
// https://api.slack.com/authentication/verifying-requests-from-slack

import { createHmac, timingSafeEqual } from 'node:crypto';
import { SIGNATURE_MAX_AGE_SECONDS } from './config.js';

export type Verdict = { ok: true } | { ok: false; reason: string };

export function verifySlackSignature(
  secret: string,
  timestampHeader: string | undefined,
  signatureHeader: string | undefined,
  rawBody: Uint8Array,
  nowSeconds = Math.floor(Date.now() / 1000)
): Verdict {
  if (!timestampHeader || !/^\d{1,12}$/.test(timestampHeader)) {
    return { ok: false, reason: 'Missing or malformed X-Slack-Request-Timestamp.' };
  }
  if (Math.abs(nowSeconds - Number(timestampHeader)) > SIGNATURE_MAX_AGE_SECONDS) {
    // A replayed request carries an old timestamp, and the signature covers it.
    return { ok: false, reason: 'The request timestamp is more than five minutes old.' };
  }
  if (!signatureHeader?.startsWith('v0=')) {
    return { ok: false, reason: 'Missing or malformed X-Slack-Signature.' };
  }

  const expected = createHmac('sha256', secret)
    .update(`v0:${timestampHeader}:`)
    .update(rawBody)
    .digest();
  const given = Buffer.from(signatureHeader.slice(3), 'hex');
  // timingSafeEqual needs equal lengths; a wrong length is a wrong signature.
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: 'The signature does not match.' };
  }
  return { ok: true };
}
