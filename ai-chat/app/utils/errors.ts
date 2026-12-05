/** Pulls the server's message out of a failed $fetch or fetch call. */
export function errorMessage(cause: unknown): string {
  if (typeof cause === 'object' && cause !== null && 'data' in cause) {
    const data = (cause as { data?: { statusMessage?: unknown; message?: unknown } }).data;
    if (typeof data?.statusMessage === 'string') return data.statusMessage;
    if (typeof data?.message === 'string') return data.message;
  }
  return 'Something went wrong. Try again in a moment.';
}
