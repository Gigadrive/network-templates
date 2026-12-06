import { desc } from 'drizzle-orm';
import Link from 'next/link';

import { AskForm } from '@/components/ask-form';
import { SignInForm } from '@/components/sign-in-form';
import { db, schema } from '@/db';
import { config } from '@/lib/config';
import { statusLabel, timeAgo } from '@/lib/format';
import { isSignInConfigured, isSignedIn } from '@/lib/session';
import { closeAbandonedResearch } from '@/lib/reaper';
import { getUsage } from '@/lib/usage';

const EXAMPLES = [
  'How much energy does Bitcoin mining use compared with a mid-sized country?',
  'What caused the 1859 Carrington Event and how often do storms like it happen?',
  'Why is the Netherlands the second largest food exporter by value?',
];

export default async function Home({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  if (!(await isSignedIn())) {
    return (
      <div className="card sign-in">
        <h1>Sign in</h1>
        {isSignInConfigured() ? (
          <>
            <p className="muted">Enter the password this app was set up with.</p>
            <SignInForm />
          </>
        ) : (
          <p className="muted">
            Sign-in is turned off until <code>RESEARCH_PASSWORD</code> is set. See the README.
          </p>
        )}
      </div>
    );
  }

  const { q } = await searchParams;
  await closeAbandonedResearch();
  const [usage, rows] = await Promise.all([
    getUsage(),
    db.select().from(schema.research).orderBy(desc(schema.research.createdAt)).limit(50),
  ]);
  const left = Math.max(0, config.runsPerDay - usage.runs);

  return (
    <>
      <section className="card ask">
        <h1>What should the agent research?</h1>
        <p className="muted">
          It plans, searches and reads sources, runs small calculations in a sandbox, and writes a cited report. That
          usually takes a minute or two; you can close the tab and come back.
        </p>
        <AskForm
          initialQuestion={typeof q === 'string' ? q.slice(0, config.maxQuestionLength) : ''}
          usage={`${left} of ${config.runsPerDay} questions left today`}
        />
      </section>

      <h2>Research</h2>
      {rows.length === 0 ? (
        <div className="list empty">
          <p style={{ margin: 0 }}>No research yet. Ask a question above, or start from one of these.</p>
          <div className="examples">
            {EXAMPLES.map((example) => (
              <Link key={example} href={`/?q=${encodeURIComponent(example)}`}>
                {example}
              </Link>
            ))}
          </div>
        </div>
      ) : (
        <ul className="list">
          {rows.map((row) => {
            const status = statusLabel(row.status);
            return (
              <li key={row.id}>
                <Link href={`/research/${row.id}`}>
                  <span className="question">{row.question}</span>
                  <span className={`chip ${status.tone}`}>{status.label}</span>
                  <span className="meta">
                    {timeAgo(row.createdAt)}
                    {row.tokensUsed > 0 && ` · ${row.tokensUsed.toLocaleString('en')} tokens`}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
