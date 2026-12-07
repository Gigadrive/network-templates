// POST /interactions: Discord's Interactions Endpoint URL. Every slash command and
// button press arrives here as a signed request and must be answered within three
// seconds; anything slower is deferred to a queue (see ask.ts).

import {
  type APIInteraction,
  type APIInteractionResponse,
  ApplicationCommandType,
  InteractionResponseType,
  InteractionType,
} from 'discord-api-types/v10';
import { Hono } from 'hono';
import { ask } from './ask.js';
import { config } from './config.js';
import { isSignedByDiscord } from './discord.js';
import { privateReply } from './options.js';
import { pollComponent, startPoll } from './poll.js';
import { listReminders, remind, reminderComponent } from './remind.js';

export const interactions = new Hono();

async function route(interaction: APIInteraction): Promise<APIInteractionResponse> {
  switch (interaction.type) {
    case InteractionType.Ping:
      return { type: InteractionResponseType.Pong };

    case InteractionType.ApplicationCommand: {
      if (interaction.data.type !== ApplicationCommandType.ChatInput) break;
      const command = interaction as typeof interaction & { data: { type: ApplicationCommandType.ChatInput } };
      switch (interaction.data.name) {
        case 'remind':
          return remind(command);
        case 'reminders':
          return listReminders(command);
        case 'poll':
          return startPoll(command);
        case 'ask':
          return ask(command);
      }
      break;
    }

    case InteractionType.MessageComponent:
      return (await reminderComponent(interaction)) ?? (await pollComponent(interaction)) ?? privateReply('This button no longer does anything.');
  }
  return privateReply('I do not know that command. Run `pnpm register` to update the bot’s commands.');
}

interactions.post('/interactions', async (c) => {
  if (!config.publicKey) {
    return c.json({ error: 'DISCORD_PUBLIC_KEY is not set.' }, 503);
  }
  // The signature covers the exact bytes Discord sent, so read the body as text before parsing it.
  const body = await c.req.text();
  if (!isSignedByDiscord(config.publicKey, c.req.header('x-signature-ed25519'), c.req.header('x-signature-timestamp'), body)) {
    return c.json({ error: 'Invalid request signature' }, 401);
  }

  let interaction: APIInteraction;
  try {
    interaction = JSON.parse(body) as APIInteraction;
  } catch {
    return c.json({ error: 'The body is not JSON.' }, 400);
  }

  try {
    return c.json(await route(interaction));
  } catch (error) {
    console.error('Could not handle the interaction:', error);
    return c.json(privateReply('Something went wrong on my side. Try again in a moment.'));
  }
});
