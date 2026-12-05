'use server';

import { eq } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import { ulid } from 'ulid';
import { start } from 'workflow/api';

import { db, schema } from '@/db';
import { config } from '@/lib/config';
import { endSession, isSameOrigin, isSignedIn, passwordMatches, startSession } from '@/lib/session';
import { reserveRun, settleTokens, today } from '@/lib/usage';
import { researchWorkflow } from '@/workflows/research';

export type FormState = { error: string | null; question?: string };

export async function signIn(_previous: FormState, formData: FormData): Promise<FormState> {
  if (!(await isSameOrigin())) return { error: 'Requests from other sites are refused.' };
  if (!passwordMatches(String(formData.get('password') ?? ''))) {
    // Slow down guessing a little.
    await new Promise((resolve) => setTimeout(resolve, 600));
    return { error: 'That password is not correct.' };
  }
  await startSession();
  redirect('/');
}

export async function signOut(): Promise<void> {
  if (await isSameOrigin()) await endSession();
  redirect('/');
}

export async function askQuestion(_previous: FormState, formData: FormData): Promise<FormState> {
  const question = String(formData.get('question') ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!(await isSameOrigin())) return { error: 'Requests from other sites are refused.', question };
  if (!(await isSignedIn())) return { error: 'Your session has ended. Reload the page and sign in.', question };
  if (question.length < 10) return { error: 'Ask a full question, at least 10 characters.', question };
  if (question.length > config.maxQuestionLength) {
    return { error: `Keep the question under ${config.maxQuestionLength} characters.`, question };
  }

  const now = new Date();
  if (!(await reserveRun(today(now)))) {
    return { error: 'The daily limit for this demo is used up. It resets at midnight UTC.', question };
  }

  const id = ulid();
  await db.insert(schema.research).values({
    id,
    question,
    tokensReserved: config.tokensPerRun,
    createdAt: now.getTime(),
  });
  try {
    const run = await start(researchWorkflow, [id, question]);
    await db.update(schema.research).set({ runId: run.runId }).where(eq(schema.research.id, id));
  } catch (error) {
    console.error('Could not start the research workflow', error);
    await db
      .update(schema.research)
      .set({ status: 'failed', error: 'The workflow could not be started.', finishedAt: Date.now() })
      .where(eq(schema.research.id, id));
    await settleTokens(today(now), config.tokensPerRun, 0);
    return { error: 'The research could not be started. Try again in a minute.', question };
  }
  redirect(`/research/${id}`);
}
