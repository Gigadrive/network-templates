'use client';

import { useActionState } from 'react';

import { signIn, type FormState } from '@/app/actions';

export function SignInForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(signIn, { error: null });
  return (
    <form action={action}>
      <label htmlFor="password">Password</label>
      <input id="password" name="password" type="password" autoComplete="current-password" required autoFocus />
      {state.error && <p className="error">{state.error}</p>}
      <p style={{ margin: '16px 0 0' }}>
        <button type="submit" className="button" disabled={pending}>
          {pending ? 'Signing in' : 'Sign in'}
        </button>
      </p>
    </form>
  );
}
