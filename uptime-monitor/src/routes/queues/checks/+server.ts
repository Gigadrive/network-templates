import { prune, runChecks } from '#lib/server/checks.ts';
import { checksQueue } from '#lib/server/queue.ts';
import type { RequestHandler } from './$types';

// The consumer path of the `checks` queue. `handler` answers 401 to any request without a valid
// delivery signature, so nobody else can trigger check runs through this URL. Returning
// acknowledges the message; throwing makes the platform retry it with backoff.
const consume = checksQueue.handler(async (job, { messageId, headers }) => {
  const source = headers['x-schedule-name'] ?? 'a manual run';
  if (job.kind === 'prune') {
    await prune();
    console.log(`Pruned old history (from ${source}).`);
    return;
  }
  const { checked, failed } = await runChecks(messageId);
  console.log(`Checked ${checked} monitors, ${failed} failing (from ${source}).`);
});

export const POST: RequestHandler = ({ request }) => {
  // Every message this queue carries is JSON, and the body is read only from a JSON request.
  const type = request.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('application/json')) {
    return new Response('Expected application/json', { status: 415 });
  }
  return consume(request);
};
