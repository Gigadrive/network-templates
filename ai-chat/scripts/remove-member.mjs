// Removes one account with its sessions, conversations, messages and usage counts, which signs
// that person out at once.
//
// Usage: node scripts/remove-member.mjs "Jonas Weber"
// It reads GIGADRIVE_DATABASE_MAIN_URL and GIGADRIVE_DATABASE_MAIN_TOKEN, like the app does.
import { createClient } from '@libsql/client';

const name = process.argv[2]?.trim().replace(/\s+/g, ' ');
if (!name) {
  console.error('Pass the member\'s name: node scripts/remove-member.mjs "Jonas Weber"');
  process.exit(1);
}

const db = createClient({
  url: process.env.GIGADRIVE_DATABASE_MAIN_URL ?? 'file:local.db',
  authToken: process.env.GIGADRIVE_DATABASE_MAIN_TOKEN,
});

const { rows } = await db.execute({ sql: 'SELECT id, name FROM users WHERE name_key = ?', args: [name.toLowerCase()] });
const user = rows[0];
if (!user) {
  console.error(`No account is named "${name}".`);
  process.exit(1);
}

const args = [user.id];
await db.batch(
  [
    { sql: 'DELETE FROM sessions WHERE user_id = ?', args },
    { sql: 'DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE user_id = ?)', args },
    { sql: 'DELETE FROM conversations WHERE user_id = ?', args },
    { sql: 'DELETE FROM usage WHERE user_id = ?', args },
    { sql: 'DELETE FROM users WHERE id = ?', args },
  ],
  'write'
);
console.log(`Removed ${user.name}.`);
