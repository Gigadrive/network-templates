'use client';

import { remove } from './actions';

export function DeleteButton({ id, slug }: { id: number; slug: string }) {
  return (
    <form
      action={remove}
      onSubmit={(event) => {
        if (!confirm(`Delete /${slug}? It stops redirecting and its click history is removed.`)) event.preventDefault();
      }}
    >
      <input type="hidden" name="id" value={id} />
      <button type="submit" className="ghost small danger" aria-label={`Delete /${slug}`}>
        Delete
      </button>
    </form>
  );
}
