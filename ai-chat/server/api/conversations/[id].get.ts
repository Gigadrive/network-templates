import { and, asc, eq } from 'drizzle-orm';

import { db, schema } from '../../db';
import { requireUser } from '../../utils/auth';

export default defineEventHandler(async (event) => {
  const user = await requireUser(event);
  const id = getRouterParam(event, 'id') ?? '';
  const [conversation] = await db
    .select()
    .from(schema.conversations)
    .where(and(eq(schema.conversations.id, id), eq(schema.conversations.userId, user.id)))
    .limit(1);
  if (!conversation) throw createError({ statusCode: 404, statusMessage: 'Conversation not found.' });

  const rows = await db
    .select({
      id: schema.messages.id,
      role: schema.messages.role,
      content: schema.messages.content,
      model: schema.messages.model,
      tokens: schema.messages.tokens,
    })
    .from(schema.messages)
    .where(eq(schema.messages.conversationId, id))
    .orderBy(asc(schema.messages.id));

  return { id: conversation.id, title: conversation.title, model: conversation.model, messages: rows };
});
