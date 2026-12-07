// Sticky URLs: every player's socket for one game, and every nudge to that game's sockets, goes to
// the one copy of the Function pinned to the key `game:<id>`.
//
// The platform runs several copies of this Function and admits each connection on its own. A
// copy holds the sockets of the games it serves, so without a pin two players of one game could
// sit on copies that never hear about each other's moves.

import { GigadriveClient } from '@gigadrive/sdk';
import { config } from './config.js';

/** A socket lives at most 4 hours, and a URL is only checked at the handshake. */
const URL_LIFETIME_SECONDS = 4 * 60 * 60;
/** Hand out a cached URL only while it has at least this long to live. */
const MIN_REMAINING_MS = 30 * 60 * 1000;
/** URLs for this many games are kept; the oldest goes first. */
const MAX_CACHED = 500;

// Inside a Function the client authenticates as the deployment itself, with no key to set.
const gigadrive = config.onPlatform ? new GigadriveClient() : null;
const cache = new Map<string, { url: string; expiresAt: number }>();

export const socketPath = (gameId: string) => `/g/${gameId}/ws`;
export const refreshPath = (gameId: string) => `/g/${gameId}/refresh`;

async function stickyUrl(gameId: string, endpoint: string, method: 'GET' | 'POST'): Promise<string> {
  const cacheKey = `${method} ${endpoint}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt - Date.now() > MIN_REMAINING_MS) return cached.url;

  // URLs minted for the same key share one pin, so the socket URL and the refresh URL of a game
  // reach the same copy, and minting a fresh one while the key is pinned rejoins it.
  const { url, expiresAt } = await gigadrive!.stickySessions.createUrl({
    key: `game:${gameId}`,
    endpoint,
    method,
    expiresInSeconds: URL_LIFETIME_SECONDS,
  });
  cache.delete(cacheKey);
  cache.set(cacheKey, { url, expiresAt: Date.parse(expiresAt) });
  for (const [key, entry] of cache) {
    if (cache.size <= MAX_CACHED && entry.expiresAt - Date.now() > MIN_REMAINING_MS) break;
    cache.delete(key);
  }
  return url;
}

/**
 * The URL a browser opens its WebSocket to: an absolute `wss://` sticky URL on the deployment's
 * own hostname, or, on your machine, a path on the page's own origin.
 */
export async function socketUrl(gameId: string): Promise<string> {
  if (!gigadrive) return socketPath(gameId);
  return (await stickyUrl(gameId, socketPath(gameId), 'GET')).replace(/^https:/, 'wss:');
}

/**
 * Tells the copy holding a game's sockets that the game changed somewhere else (a player joined
 * over HTTP, or a turn deadline passed in the queue consumer), so it reloads and pushes the news.
 * A failure is only logged: every browser also checks for changes every 20 seconds.
 */
export async function nudgeRemote(gameId: string): Promise<void> {
  if (!gigadrive) return;
  try {
    const url = await stickyUrl(gameId, refreshPath(gameId), 'POST');
    const response = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(5_000) });
    if (!response.ok) console.warn(`Refreshing game ${gameId} answered ${response.status}`);
  } catch (error) {
    console.warn(`Could not refresh game ${gameId}:`, error);
  }
}
