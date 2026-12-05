import { and, eq } from 'drizzle-orm';

import { db, schema } from '../../db';
import { requireUser } from '../../utils/auth';

export default defineEventHandler(async (event) => {
  const user = await requireUser(event);
  const id = getRouterParam(event, 'id') ?? '';
  const [conversation] = await db
    .select({ id: schema.conversations.id })
    .from(schema.conversations)
    .where(and(eq(schema.conversations.id, id), eq(schema.conversations.userId, user.id)))
    .limit(1);
  if (!conversation) throw createError({ statusCode: 404, statusMessage: 'Conversation not found.' });

  // Tokens already used stay counted: the usage table is separate from the messages.
  await db.batch([
    db.delete(schema.messages).where(eq(schema.messages.conversationId, id)),
    db.delete(schema.conversations).where(eq(schema.conversations.id, id)),
  ]);
  setResponseStatus(event, 204);
  return null;
});
