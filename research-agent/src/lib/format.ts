const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** "3 minutes ago", "yesterday". */
export function timeAgo(ms: number, now = Date.now()): string {
  const seconds = Math.round((ms - now) / 1000);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
  ];
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  }
  return 'just now';
}

export function statusLabel(status: string): { label: string; tone: 'running' | 'done' | 'failed' } {
  if (status === 'done') return { label: 'Done', tone: 'done' };
  if (status === 'failed') return { label: 'Failed', tone: 'failed' };
  return { label: 'Researching', tone: 'running' };
}
