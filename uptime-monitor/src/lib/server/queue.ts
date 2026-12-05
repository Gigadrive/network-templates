import { queue } from '@gigadrive/sdk';

/** What a message on the `checks` queue asks for. Both schedules in gigadrive.yaml send one. */
export type CheckJob = { kind: 'run' } | { kind: 'prune' };

function validate(payload: unknown): CheckJob {
  const kind = payload && typeof payload === 'object' && 'kind' in payload ? payload.kind : undefined;
  if (kind === 'run' || kind === 'prune') return { kind };
  // The SDK dead-letters a payload that fails validation, since retrying cannot fix it.
  throw new Error('Expected a message of { "kind": "run" } or { "kind": "prune" }');
}

/**
 * The push queue declared in gigadrive.yaml. Inside a deployment it needs no configuration: the
 * SDK authenticates with the Function's own credential and verifies deliveries with the signing
 * secret the platform injects.
 */
export const checksQueue = queue<CheckJob>('checks', { validate });
