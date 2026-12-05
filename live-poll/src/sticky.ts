// The socket address every voter and screen of a poll connects to.
//
// The platform runs several copies of this Function and admits each connection on its own,
// so without help two voters of one poll could land on copies that never see each other's
// votes. A sticky URL minted with the key `poll:<code>` sends every connection that uses it
// to the one copy pinned to that key, which is the copy holding the poll's live tally.

import { GigadriveClient } from '@gigadrive/sdk';
import { config } from './config.js';

/** Long enough for a session: a socket lives at most 4 hours, and a URL is only checked at the handshake. */
const URL_LIFETIME_SECONDS = 4 * 60 * 60;
/** Hand out a cached URL only while it has at least this long to live. */
const MIN_REMAINING_MS = 30 * 60 * 1000;
/** URLs for this many polls are kept; the oldest goes first. */
const MAX_CACHED = 500;

// Inside a Function the client authenticates as the deployment itself, with no key to set.
const gigadrive = config.onPlatform ? new GigadriveClient() : null;
const cache = new Map<string, { url: string; expiresAt: number }>();

export const socketPath = (code: string) => `/p/${code}/ws`;

/**
 * Returns the URL a browser opens its WebSocket to: an absolute `wss://` sticky URL on the
 * deployment's own hostname, or, on your machine, a path on the page's own origin.
 */
export async function socketUrl(code: string): Promise<string> {
  if (!gigadrive) return socketPath(code);

  const cached = cache.get(code);
  if (cached && cached.expiresAt - Date.now() > MIN_REMAINING_MS) return cached.url;

  // URLs minted for the same key share one pin, so caching them per copy is safe, and
  // minting a fresh one while the key is pinned rejoins the same copy.
  const { url, expiresAt } = await gigadrive.stickySessions.createUrl({
    key: `poll:${code}`,
    endpoint: socketPath(code),
    expiresInSeconds: URL_LIFETIME_SECONDS,
  });
  const socket = url.replace(/^https:/, 'wss:');
  cache.delete(code);
  cache.set(code, { url: socket, expiresAt: Date.parse(expiresAt) });
  for (const [key, entry] of cache) {
    if (cache.size <= MAX_CACHED && entry.expiresAt - Date.now() > MIN_REMAINING_MS) break;
    cache.delete(key);
  }
  return socket;
}
