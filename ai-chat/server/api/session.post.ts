import { eq, sql } from 'drizzle-orm';

import { db, schema } from '../db';
import { burnPasswordCheck, hashPassword, secretsMatch, startSession, verifyPassword } from '../utils/auth';
import { chatPassword } from '../utils/config';

// After this many wrong passwords in a row, a name can try again only once a minute.
const MAX_FAILED_SIGN_INS = 5;
const RETRY_AFTER_MS = 60_000;

/** A short random pause after every failure, which makes guessing slow without bothering people. */
const pauseAfterFailure = () => new Promise((resolve) => setTimeout(resolve, 400 + Math.random() * 400));

export default defineEventHandler(async (event) => {
  const body = await readBody<unknown>(event);
  if (typeof body !== 'object' || body === null) {
    throw createError({ statusCode: 400, statusMessage: 'Send a JSON body.' });
  }
  const { mode, name, password, accessPassword } = body as Record<string, unknown>;

  if (mode !== 'sign-in' && mode !== 'sign-up') {
    throw createError({ statusCode: 400, statusMessage: 'mode must be "sign-in" or "sign-up".' });
  }
  const displayName = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
  if (displayName.length < 1 || displayName.length > 40) {
    throw createError({ statusCode: 400, statusMessage: 'Enter a name of 1 to 40 characters.' });
  }
  if (typeof password !== 'string' || password.length < 8) {
    throw createError({ statusCode: 400, statusMessage: 'Your password needs at least 8 characters.' });
  }
  if (password.length > 200) {
    throw createError({ statusCode: 400, statusMessage: 'Your password can have at most 200 characters.' });
  }
  const nameKey = displayName.toLowerCase();

  if (mode === 'sign-in') {
    const [user] = await db.select().from(schema.users).where(eq(schema.users.nameKey, nameKey)).limit(1);
    if (!user) {
      await burnPasswordCheck(password);
      await pauseAfterFailure();
      throw createError({ statusCode: 401, statusMessage: 'That name and password do not match an account.' });
    }
    const lastFailure = user.lastFailedSignInAt?.getTime() ?? 0;
    if (user.failedSignIns >= MAX_FAILED_SIGN_INS && Date.now() - lastFailure < RETRY_AFTER_MS) {
      await pauseAfterFailure();
      throw createError({ statusCode: 429, statusMessage: 'Too many failed sign-ins. Wait a minute and try again.' });
    }
    if (!(await verifyPassword(password, user.passwordHash))) {
      await db
        .update(schema.users)
        .set({ failedSignIns: sql`${schema.users.failedSignIns} + 1`, lastFailedSignInAt: new Date() })
        .where(eq(schema.users.id, user.id));
      await pauseAfterFailure();
      throw createError({ statusCode: 401, statusMessage: 'That name and password do not match an account.' });
    }
    if (user.failedSignIns > 0) {
      await db.update(schema.users).set({ failedSignIns: 0, lastFailedSignInAt: null }).where(eq(schema.users.id, user.id));
    }
    await startSession(event, user.id);
    return { name: user.name };
  }

  const expected = chatPassword();
  if (!expected) {
    throw createError({
      statusCode: 503,
      statusMessage: 'New accounts are closed until CHAT_PASSWORD is set on the application.',
    });
  }
  if (typeof accessPassword !== 'string' || !secretsMatch(accessPassword, expected)) {
    await pauseAfterFailure();
    throw createError({ statusCode: 403, statusMessage: 'The access password is not correct.' });
  }

  const taken = createError({ statusCode: 409, statusMessage: 'That name is taken. Sign in, or pick another name.' });
  const [existing] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.nameKey, nameKey))
    .limit(1);
  if (existing) throw taken;

  let user: { id: number; name: string } | undefined;
  try {
    [user] = await db
      .insert(schema.users)
      .values({ name: displayName, nameKey, passwordHash: await hashPassword(password), createdAt: new Date() })
      .returning({ id: schema.users.id, name: schema.users.name });
  } catch (error) {
    // Two sign-ups with the same name at once: the unique index lets only one through.
    if (isUniqueViolation(error)) throw taken;
    throw error;
  }
  await startSession(event, user!.id);
  setResponseStatus(event, 201);
  return { name: user!.name };
});

function isUniqueViolation(error: unknown): boolean {
  for (let current: unknown = error; current instanceof Error; current = current.cause) {
    if (current.message.includes('UNIQUE constraint failed')) return true;
  }
  return false;
}
