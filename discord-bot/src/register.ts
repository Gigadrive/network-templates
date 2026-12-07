// `pnpm register` tells Discord which slash commands the bot has. Run it once after
// setting up the application, and again whenever you change src/commands.ts.
//
//   pnpm register                    every server the bot is in
//   pnpm register -- --guild <id>    one server only, handy for trying out changes

import { commands } from './commands.js';
import { config } from './config.js';
import { discordApi } from './discord.js';

const guildFlag = process.argv.indexOf('--guild');
const guildId = guildFlag === -1 ? null : process.argv[guildFlag + 1];

if (!config.applicationId || !config.botToken) {
  console.error('Set DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN in .env first (see .env.example).');
  process.exit(1);
}
if (guildFlag !== -1 && !guildId) {
  console.error('Pass the server ID after --guild.');
  process.exit(1);
}

// Both calls replace the whole list, so a command removed from commands.ts disappears from Discord too.
const api = discordApi(config.botToken);
const registered = guildId
  ? await api.applicationCommands.bulkOverwriteGuildCommands(config.applicationId, guildId, commands)
  : await api.applicationCommands.bulkOverwriteGlobalCommands(config.applicationId, commands);
console.log(`Registered ${registered.map((c) => `/${c.name}`).join(', ')}${guildId ? ` in server ${guildId}` : ''}.`);
