import { GigadriveClient } from '@gigadrive/sdk';

let client: GigadriveClient | undefined;

/**
 * The AI Gateway client, or `undefined` until the application API key is stored.
 *
 * The key lives under AI_GATEWAY_CLIENT_ID and AI_GATEWAY_CLIENT_SECRET because names starting
 * with GIGADRIVE_ are reserved: inside a Function they hold the Function's own credential,
 * which cannot call the AI Gateway. The SDK exchanges the key for a five-minute access token
 * and renews it before it expires, so one client serves the Function for its whole life.
 */
export function gateway(): GigadriveClient | undefined {
  const clientId = process.env.AI_GATEWAY_CLIENT_ID?.trim();
  const clientSecret = process.env.AI_GATEWAY_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return undefined;
  client ??= new GigadriveClient({ clientId, clientSecret });
  return client;
}
