import { eq } from 'drizzle-orm';

import { db, schema } from '../db';
import { hashPassword, secretsMatch, startSession, verifyPassword } from '../utils/auth';
import { chatPassword } from '../utils/config';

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
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
    throw createError({ statusCode: 400, statusMessage: 'Your password needs at least 8 characters.' });
  }
  const nameKey = displayName.toLowerCase();

  if (mode === 'sign-in') {
    const [user] = await db.select().from(schema.users).where(eq(schema.users.nameKey, nameKey)).limit(1);
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw createError({ statusCode: 401, statusMessage: 'That name and password do not match an account.' });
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
    throw createError({ statusCode: 403, statusMessage: 'The access password is not correct.' });
  }

  const [existing] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.nameKey, nameKey))
    .limit(1);
  if (existing) {
    throw createError({ statusCode: 409, statusMessage: 'That name is taken. Sign in, or pick another name.' });
  }

  const [user] = await db
    .insert(schema.users)
    .values({ name: displayName, nameKey, passwordHash: await hashPassword(password), createdAt: new Date() })
    .returning({ id: schema.users.id, name: schema.users.name });
  await startSession(event, user!.id);
  setResponseStatus(event, 201);
  return { name: user!.name };
});
