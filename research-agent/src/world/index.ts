import { createWorkflowQueue } from '@gigadrive/sdk';
import { createWorld as createLocalWorld } from '@workflow/world-local';
import { mintedSpecVersion, type MessageId, type World } from '@workflow/world';

import { client } from '../db';
import { createStorage } from './storage';
import { createStreamer } from './streamer';

/** Where Gigadrive Network delivers workflow messages. It must match the consumer in gigadrive.yaml. */
export const WORKFLOW_CONSUMER_PATH = '/api/workflow';

/**
 * The Workflow SDK World this app runs on: storage and streams in the app's SQLite database,
 * and a queue that delivers each workflow message to the app.
 *
 * Deployed, the queue is a Gigadrive Network push queue. Its adapter signs every delivery and
 * rejects unsigned ones with a 401 before the runtime sees them, so the runtime's own check of
 * the flow route is skipped. On your machine there is no Gigadrive queue, so the queue of the
 * Workflow SDK's local World stands in: it posts to the dev server and authenticates with a key
 * in `.next/workflow-data`. Storage and streams are the same SQLite code in both places.
 */
export function createWorld(): World {
  const storage = createStorage(client);
  const streamer = createStreamer(client);
  // spec 8: this World does not implement the in-band writer fence that spec 9 runs need.
  const specVersion = mintedSpecVersion(process.env);

  if (process.env.GIGADRIVE_DEPLOYMENT_ID) {
    return {
      specVersion,
      ...storage,
      ...streamer,
      ...createWorkflowQueue<MessageId>({ consumerPath: WORKFLOW_CONSUMER_PATH }),
      queueAuthMode: 'skip',
    };
  }

  const local = createLocalWorld({ dataDir: '.next/workflow-data' });
  return {
    specVersion,
    ...storage,
    ...streamer,
    getDeploymentId: local.getDeploymentId,
    queue: local.queue,
    queueBatch: local.queueBatch,
    createQueueHandler: local.createQueueHandler,
    queueAuthMode: local.queueAuthMode,
    start: local.start,
    close: local.close,
  };
}
