'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Left and right arrows move through the series; Escape goes back to it. */
export function PhotoKeys({ previous, next, back }: { previous: string; next: string; back: string }) {
  const router = useRouter();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) {
        return;
      }
      const href = event.key === 'ArrowLeft' ? previous : event.key === 'ArrowRight' ? next : event.key === 'Escape' ? back : null;
      if (!href) return;
      event.preventDefault();
      router.push(href, { scroll: href === back });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [router, previous, next, back]);

  return null;
}
