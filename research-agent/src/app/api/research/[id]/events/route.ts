import { eq } from 'drizzle-orm';
import { getRun } from 'workflow/api';

import { db, schema } from '@/db';
import { isSignedIn } from '@/lib/session';
import type { Progress } from '@/workflows/types';

async function isOver(id: string): Promise<boolean> {
  const [row] = await db.select({ status: schema.research.status }).from(schema.research).where(eq(schema.research.id, id));
  return row?.status === 'done' || row?.status === 'failed';
}

/** A connection ends after this long; the browser reconnects and continues where it stopped. */
const CONNECTION_MS = 25_000;

/**
 * The question's progress as Server-Sent Events, read from the workflow run's stream. Each event
 * carries its position in the stream as its id, so a reconnecting browser (after this route ends
 * the connection, or after a reload) sends `Last-Event-ID` and picks up at the next one.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isSignedIn())) return new Response('Sign in first.', { status: 401 });
  const { id } = await params;
  const [row] = await db
    .select({ runId: schema.research.runId, status: schema.research.status })
    .from(schema.research)
    .where(eq(schema.research.id, id));
  if (!row) return new Response('Not found.', { status: 404 });

  const lastId = Number(request.headers.get('last-event-id') ?? new URL(request.url).searchParams.get('after') ?? -1);
  const startIndex = Number.isInteger(lastId) && lastId >= -1 ? lastId + 1 : 0;
  const encoder = new TextEncoder();

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => controller.enqueue(encoder.encode(text));
      send('retry: 1000\n\n');
      if (!row.runId) {
        // The run is still being created (the browser asks again in a second), or never started.
        if (row.status === 'failed') send('event: end\ndata: {}\n\n');
        controller.close();
        return;
      }

      const run = getRun(row.runId);
      const reader = run.getReadable<Progress>({ startIndex }).getReader();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        void reader.cancel();
      }, CONNECTION_MS);
      request.signal.addEventListener('abort', () => void reader.cancel());
      let index = startIndex;
      let ended = false;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          send(`id: ${index}\ndata: ${JSON.stringify(value)}\n\n`);
          index++;
        }
        // The stream ends when the workflow closes it. A run that stopped without closing it
        // (it crashed outside a step, or was closed as abandoned) is over too, or the browser
        // would reconnect for ever.
        ended = !timedOut || (await isOver(id)) || ['completed', 'failed', 'cancelled'].includes(await run.status);
      } catch (error) {
        console.error('Reading the progress stream failed', error);
      } finally {
        clearTimeout(timer);
      }
      if (ended && !request.signal.aborted) send('event: end\ndata: {}\n\n');
      controller.close();
    },
  });

  return new Response(body, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    },
  });
}
