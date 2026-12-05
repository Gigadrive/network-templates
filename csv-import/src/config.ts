/**
 * Every variable the app reads. On Gigadrive Network the platform injects the GIGADRIVE_* values;
 * locally they come from .env, which `pnpm start` loads.
 */
function megabytes(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number of megabytes`);
  return value;
}

export const config = {
  /** Password for the whole app. Without it, nobody can sign in. */
  password: process.env.ADMIN_PASSWORD ?? '',
  /** Largest CSV a person can upload. */
  maxUploadBytes: Math.floor(megabytes('MAX_UPLOAD_MB', 500) * 1024 * 1024),
  /** Local development only: the environment whose bucket an API key on your machine should use. */
  storageEnvironment: process.env.STORAGE_ENVIRONMENT || undefined,
  /**
   * Set in every deployed Function of an environment. Without it the app is running on your
   * machine, where no push delivery can reach it, so jobs run in the same process instead.
   */
  queueSigningSecret: process.env.GIGADRIVE_QUEUE_SIGNING_SECRET || undefined,
};
