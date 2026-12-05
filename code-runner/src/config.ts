/**
 * Settings read from the environment once, at start. Every variable here is listed in
 * README.md and .env.example.
 */

export const LANGUAGES = ['python', 'node', 'bash'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Built-in images used for each language when RUNNER_IMAGE is not set. */
const BUILT_IN_IMAGES: Record<Language, string> = {
  python: 'python3.13',
  node: 'node22',
  bash: 'debian12',
};

function readInteger(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}, got "${raw}"`);
  }
  return value;
}

const customImage = process.env.RUNNER_IMAGE?.trim() || null;

export const config = {
  /** Shared access password. Without it, the app refuses every sign-in. */
  password: process.env.RUNNER_PASSWORD ?? '',
  /** Custom image built from image/Dockerfile, used for every language when set. */
  customImage,
  /** Runs allowed per hour, counted separately per session and per IP address. */
  runsPerHour: readInteger('RUNS_PER_HOUR', 20, 1, 10_000),
  /** Hard limit on one run, after which the program is killed. */
  runTimeoutSeconds: readInteger('RUN_TIMEOUT_SECONDS', 20, 1, 120),
  /** Longest snippet accepted, in bytes. */
  maxCodeBytes: 64 * 1024,
  /** Output streamed back per run before the program is stopped. */
  maxOutputBytes: 256 * 1024,
  /** How long a run may wait for its microVM to start. */
  bootTimeoutSeconds: 45,
  /** How long a sign-in lasts. */
  sessionDays: 7,
} as const;

export function imageFor(language: Language): string {
  return config.customImage ?? BUILT_IN_IMAGES[language];
}
