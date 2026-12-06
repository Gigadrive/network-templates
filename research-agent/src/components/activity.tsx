'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import type { Progress } from '@/workflows/types';

const TOOL_LABEL = { search: 'Searched Wikipedia', fetch: 'Read a page', python: 'Ran Python' } as const;

function elapsed(from: number, at: number): string {
  const seconds = Math.max(0, Math.round((at - from) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function Item({ item, start }: { item: Progress; start: number }) {
  const head = (label: React.ReactNode) => (
    <div className="head">
      {label}
      <span className="time">{elapsed(start, item.at)}</span>
    </div>
  );
  switch (item.kind) {
    case 'plan':
      return (
        <li>
          {head(<span className="label">Made a plan</span>)}
          <ol>
            {item.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </li>
      );
    case 'thought':
      return (
        <li>
          {head(<span className="thought">{item.text}</span>)}
        </li>
      );
    case 'tool':
      return (
        <li className={item.ok ? 'tool' : 'tool failed'}>
          {head(<span className="label">{TOOL_LABEL[item.tool]}</span>)}
          {item.tool === 'python' ? (
            <pre>{item.input}</pre>
          ) : (
            <div className="detail">{item.input}</div>
          )}
          <div className="detail">{item.tool === 'python' ? <pre>{item.summary}</pre> : item.summary}</div>
        </li>
      );
    case 'writing':
      return (
        <li>
          {head(<span className="label">{item.text}</span>)}
        </li>
      );
    case 'done':
      return (
        <li>
          {head(<span className="label">Finished</span>)}
          <div className="detail">{item.tokens.toLocaleString('en')} tokens used</div>
        </li>
      );
    case 'failed':
      return (
        <li className="failed">
          {head(<span className="label">Stopped</span>)}
          <div className="detail">{item.message}</div>
        </li>
      );
  }
}

/**
 * The agent's progress, read from the workflow run's stream as Server-Sent Events. The browser
 * reconnects on its own when a connection ends and sends the id of the last event it received,
 * so after a reload or a dropped connection the list continues where it was.
 */
export function Activity({ researchId, finished }: { researchId: string; finished: boolean }) {
  const router = useRouter();
  const [items, setItems] = useState<Progress[]>([]);
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    const source = new EventSource(`/api/research/${researchId}/events`);
    source.onmessage = (event) => {
      const index = Number(event.lastEventId);
      const progress = JSON.parse(event.data) as Progress;
      // Keyed by position, so an event delivered twice is shown once.
      setItems((previous) => {
        const next = [...previous];
        next[index] = progress;
        return next;
      });
    };
    source.addEventListener('end', () => {
      source.close();
      setEnded(true);
      // Show the report the server has now saved.
      if (!finished) router.refresh();
    });
    return () => source.close();
  }, [researchId, finished, router]);

  // A step that was retried after writing its line writes it again under the same key: keep one.
  const byKey = new Map<string, Progress>();
  for (const item of items) if (item) byKey.set(item.key, item);
  const shown = [...byKey.values()];
  const start = shown[0]?.at ?? 0;
  return (
    <aside className="card activity">
      <h2>Activity</h2>
      {shown.length === 0 && !ended && <p className="muted small">Waiting for the agent to start.</p>}
      <ul className="timeline">
        {shown.map((item) => (
          <Item key={item.key} item={item} start={start} />
        ))}
      </ul>
      {!ended && !finished && shown.length > 0 && <p className="muted small">Working…</p>}
    </aside>
  );
}
