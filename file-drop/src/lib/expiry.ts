/** How long a share link works, chosen by the person uploading. */
export const EXPIRY_OPTIONS = [
  { seconds: 60 * 60, label: '1 hour' },
  { seconds: 24 * 60 * 60, label: '1 day' },
  { seconds: 7 * 24 * 60 * 60, label: '7 days' },
  { seconds: 30 * 24 * 60 * 60, label: '30 days' },
] as const;

export const DEFAULT_EXPIRY_SECONDS = 7 * 24 * 60 * 60;

export function isAllowedExpiry(seconds: unknown): seconds is number {
  return EXPIRY_OPTIONS.some((option) => option.seconds === seconds);
}
