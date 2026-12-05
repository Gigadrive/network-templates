import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  // Lowercased name, so "Ada" and "ada" are the same account.
  nameKey: text('name_key').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  // Consecutive failed sign-ins, reset by a successful one. Used to slow down password guessing.
  failedSignIns: integer('failed_sign_ins').notNull().default(0),
  lastFailedSignInAt: integer('last_failed_sign_in_at', { mode: 'timestamp_ms' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

export const sessions = sqliteTable(
  'sessions',
  {
    // SHA-256 of the cookie value. The cookie itself is never stored.
    tokenHash: text('token_hash').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('sessions_user_idx').on(table.userId)]
);

export const conversations = sqliteTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    title: text('title').notNull(),
    model: text('model').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('conversations_user_idx').on(table.userId, table.updatedAt)]
);

export const messages = sqliteTable(
  'messages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id),
    role: text('role', { enum: ['user', 'assistant'] }).notNull(),
    content: text('content').notNull(),
    model: text('model'),
    // Tokens the request that produced this answer used, prompt and completion together.
    tokens: integer('tokens').notNull().default(0),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('messages_conversation_idx').on(table.conversationId, table.id)]
);

// One row per user per calendar month (UTC). Kept apart from messages so deleting a
// conversation does not hand tokens back.
export const usage = sqliteTable(
  'usage',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    month: text('month').notNull(),
    tokens: integer('tokens').notNull().default(0),
    requests: integer('requests').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.userId, table.month] })]
);
