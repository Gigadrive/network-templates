import { eq } from 'drizzle-orm';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';

import { Activity } from '@/components/activity';
import { Report } from '@/components/report';
import { db, schema } from '@/db';
import { statusLabel, timeAgo } from '@/lib/format';
import { closeAbandonedResearch } from '@/lib/reaper';
import { isSignedIn } from '@/lib/session';

export default async function ResearchPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isSignedIn())) redirect('/');
  const { id } = await params;
  await closeAbandonedResearch();
  const [row] = await db.select().from(schema.research).where(eq(schema.research.id, id));
  if (!row) notFound();

  const status = statusLabel(row.status);
  const finished = row.status === 'done' || row.status === 'failed';
  const sources = row.sources ? (JSON.parse(row.sources) as { title: string; url: string }[]) : [];

  return (
    <>
      <Link href="/" className="back">
        ← All research
      </Link>
      <header className="research-head">
        <h1>{row.question}</h1>
        <div className="meta">
          <span className={`chip ${status.tone}`}>{status.label}</span>
          <span>Asked {timeAgo(row.createdAt)}</span>
          {row.tokensUsed > 0 && <span>{row.tokensUsed.toLocaleString('en')} tokens</span>}
        </div>
      </header>

      <div className="research">
        {row.status === 'done' && row.report ? (
          <Report markdown={row.report} sources={sources} />
        ) : row.status === 'failed' ? (
          <div className="card waiting">
            <div>
              <p style={{ color: 'var(--danger)', margin: '0 0 6px' }}>The research stopped before it finished.</p>
              <p className="small" style={{ margin: 0 }}>
                {row.error ?? 'No reason was recorded.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="card waiting">
            <p style={{ margin: 0 }}>
              The report appears here when the agent finishes.
              <br />
              <span className="small">Follow its progress on the right. Closing this tab does not stop it.</span>
            </p>
          </div>
        )}
        <Activity researchId={row.id} finished={finished} />
      </div>
    </>
  );
}
