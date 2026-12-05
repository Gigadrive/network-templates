'use client';

import { useActionState } from 'react';

import { askQuestion, type FormState } from '@/app/actions';

export function AskForm({ initialQuestion, usage }: { initialQuestion: string; usage: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(askQuestion, { error: null });
  return (
    <form action={action}>
      <label htmlFor="question" className="sr-only">
        Question
      </label>
      <textarea
        id="question"
        name="question"
        maxLength={500}
        required
        placeholder="How did the Rhine's shipping volume change during recent droughts?"
        defaultValue={state.question ?? initialQuestion}
      />
      {state.error && <p className="error">{state.error}</p>}
      <div className="row">
        <span className="muted small">{usage}</span>
        <button type="submit" className="button" disabled={pending}>
          {pending ? 'Starting' : 'Start research'}
        </button>
      </div>
    </form>
  );
}
