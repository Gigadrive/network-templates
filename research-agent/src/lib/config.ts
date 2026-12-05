/**
 * Settings read from the environment. Every variable here is listed in README.md and .env.example.
 */

function readInteger(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}, got "${raw}"`);
  }
  return value;
}

export const config = {
  /** The shared sign-in password. Without it, sign-in is turned off. */
  password: process.env.RESEARCH_PASSWORD ?? '',
  /** The AI Gateway model every step uses. */
  model: process.env.RESEARCH_MODEL?.trim() || 'openai/gpt-4.1-mini',
  /** Questions the whole app accepts per UTC day. */
  runsPerDay: readInteger('RUNS_PER_DAY', 20, 1, 10_000),
  /** AI Gateway tokens the whole app may spend per UTC day. */
  tokensPerDay: readInteger('TOKENS_PER_DAY', 1_000_000, 10_000, 1_000_000_000),
  /** Tokens one question may spend. Reserved from the daily allowance when it is accepted. */
  tokensPerRun: readInteger('TOKENS_PER_RUN', 60_000, 20_000, 1_000_000),
  /** Longest question accepted, in characters. */
  maxQuestionLength: 500,
  /** How long a sign-in lasts. */
  sessionDays: 7,
} as const;
