'use client';

import { useActionState } from 'react';

import { create, type CreateState } from './actions';
import { CopyButton } from './copy-button';

export function CreateForm({ origin }: { origin: string }) {
  const [state, action, pending] = useActionState<CreateState, FormData>(create, { status: 'idle' });
  const values = state.status === 'error' ? state.values : { url: '', slug: '' };
  const fieldError = (field: 'url' | 'slug') =>
    state.status === 'error' && state.field === field ? state.error : null;

  return (
    // The key resets the inputs after a link is created.
    <form action={action} className="card create" key={state.status === 'created' ? state.slug : 'form'}>
      <h2>New short link</h2>
      <div className="fields">
        <div className="field grow">
          <label htmlFor="url">Destination URL</label>
          <input
            id="url"
            name="url"
            type="url"
            inputMode="url"
            placeholder="https://example.com/a/long/page?utm_source=newsletter"
            defaultValue={values.url}
            aria-invalid={fieldError('url') ? true : undefined}
            required
          />
          {fieldError('url') && <p className="error">{fieldError('url')}</p>}
        </div>
        <div className="field">
          <label htmlFor="slug">
            Slug <span className="muted">(optional)</span>
          </label>
          <div className="prefixed">
            <span className="prefix">{origin.replace(/^https?:\/\//, '')}/</span>
            <input
              id="slug"
              name="slug"
              placeholder="random"
              defaultValue={values.slug}
              aria-invalid={fieldError('slug') ? true : undefined}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          {fieldError('slug') && <p className="error">{fieldError('slug')}</p>}
        </div>
        <button type="submit" className="primary" disabled={pending}>
          {pending ? 'Creating…' : 'Create link'}
        </button>
      </div>
      {state.status === 'created' && (
        <p className="success" role="status">
          Created <strong>{`${origin}/${state.slug}`}</strong>
          <CopyButton text={`${origin}/${state.slug}`} />
        </p>
      )}
    </form>
  );
}
