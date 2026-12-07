// The slash commands, as `pnpm register` sends them to Discord. Change a name or
// an option here, run `pnpm register` again, and Discord shows the new version.

import { SlashCommandBuilder } from '@discordjs/builders';
import {
  ApplicationIntegrationType,
  InteractionContextType,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord-api-types/v10';

/** Installed to a server; usable there and in a direct message with the bot. */
function command(name: string, description: string) {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
    .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM);
}

const ordinals = ['First', 'Second', 'Third', 'Fourth', 'Fifth'];

export const commands: RESTPostAPIChatInputApplicationCommandsJSONBody[] = [
  command('remind', 'Get a reminder in this channel later')
    .addStringOption((o) => o.setName('in').setDescription('How long from now, such as 20m, 2h, 1d12h or 2w').setRequired(true).setMaxLength(20))
    .addStringOption((o) => o.setName('about').setDescription('What to remind you about').setRequired(true).setMaxLength(1000)),

  command('reminders', 'See and cancel your upcoming reminders'),

  ordinals.reduce(
    (builder, ordinal, i) =>
      builder.addStringOption((o) =>
        o
          .setName(`option${i + 1}`)
          .setDescription(`${ordinal} answer`)
          .setRequired(i < 2)
          .setMaxLength(80)
      ),
    command('poll', 'Ask the channel a question with up to five answers').addStringOption((o) =>
      o.setName('question').setDescription('The question').setRequired(true).setMaxLength(200)
    )
  ),

  command('ask', 'Ask an AI model a question and get the answer here').addStringOption((o) =>
    o.setName('question').setDescription('Your question').setRequired(true).setMaxLength(1000)
  ),
].map((builder) => builder.toJSON());
