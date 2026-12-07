// The slash commands, as `pnpm register` sends them to Discord. Change a name or
// an option here, run `pnpm register` again, and Discord shows the new version.

import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  ApplicationIntegrationType,
  InteractionContextType,
  type RESTPutAPIApplicationCommandsJSONBody,
} from 'discord-api-types/v10';

/** Installed to a server; usable there and in a direct message with the bot. */
const everywhereTheBotIs = {
  type: ApplicationCommandType.ChatInput as const,
  integration_types: [ApplicationIntegrationType.GuildInstall],
  contexts: [InteractionContextType.Guild, InteractionContextType.BotDM],
};

export const commands: RESTPutAPIApplicationCommandsJSONBody = [
  {
    ...everywhereTheBotIs,
    name: 'remind',
    description: 'Get a reminder in this channel later',
    options: [
      {
        type: ApplicationCommandOptionType.String,
        name: 'in',
        description: 'How long from now, such as 20m, 2h, 1d12h or 2w',
        required: true,
        max_length: 20,
      },
      {
        type: ApplicationCommandOptionType.String,
        name: 'about',
        description: 'What to remind you about',
        required: true,
        max_length: 1000,
      },
    ],
  },
  {
    ...everywhereTheBotIs,
    name: 'reminders',
    description: 'See and cancel your upcoming reminders',
  },
  {
    ...everywhereTheBotIs,
    name: 'poll',
    description: 'Ask the channel a question with up to five answers',
    options: [
      { type: ApplicationCommandOptionType.String, name: 'question', description: 'The question', required: true, max_length: 200 },
      { type: ApplicationCommandOptionType.String, name: 'option1', description: 'First answer', required: true, max_length: 80 },
      { type: ApplicationCommandOptionType.String, name: 'option2', description: 'Second answer', required: true, max_length: 80 },
      { type: ApplicationCommandOptionType.String, name: 'option3', description: 'Third answer', max_length: 80 },
      { type: ApplicationCommandOptionType.String, name: 'option4', description: 'Fourth answer', max_length: 80 },
      { type: ApplicationCommandOptionType.String, name: 'option5', description: 'Fifth answer', max_length: 80 },
    ],
  },
  {
    ...everywhereTheBotIs,
    name: 'ask',
    description: 'Ask an AI model a question and get the answer here',
    options: [
      {
        type: ApplicationCommandOptionType.String,
        name: 'question',
        description: 'Your question',
        required: true,
        max_length: 1000,
      },
    ],
  },
];
