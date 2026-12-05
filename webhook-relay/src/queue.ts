// The queue every accepted webhook goes through. Inside a deployment the SDK
// authenticates with the Function's own credential, so no API key is needed.

import { GigadriveClient, queue } from '@gigadrive/sdk';
import { QUEUE_NAME } from './config.js';

/** The raw webhook body travels as the message body, byte for byte. */
export const webhooks = queue<Uint8Array>(QUEUE_NAME);

/** Headers that carry what the relay learned about an event along with its message. */
export const RELAY_HEADERS = {
  source: 'x-relay-source',
  eventType: 'x-relay-event-type',
  eventId: 'x-relay-provider-event-id',
  contentType: 'x-relay-content-type',
  receivedAt: 'x-relay-received-at',
} as const;

let client: GigadriveClient | undefined;

/** Lists dead letters, which the queue handle does not cover. Created on first use. */
export function queuesApi() {
  client ??= new GigadriveClient();
  return client.queues;
}
