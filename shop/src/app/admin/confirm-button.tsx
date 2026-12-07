'use client';

import { useFormStatus } from 'react-dom';

/** A submit button that asks first. */
export function ConfirmButton({
  children,
  question,
  className = 'secondary',
}: {
  children: React.ReactNode;
  question: string;
  className?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className={className}
      disabled={pending}
      onClick={(event) => {
        if (!window.confirm(question)) event.preventDefault();
      }}
    >
      {children}
    </button>
  );
}

/** A submit button that shows it is working. */
export function SubmitButton({ children, className = 'secondary' }: { children: React.ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending}>
      {children}
    </button>
  );
}
