// Small readers for what a slash command was given.

import {
  ApplicationCommandOptionType,
  type APIChatInputApplicationCommandInteraction,
  type APIInteractionResponse,
  InteractionResponseType,
  MessageFlags,
} from 'discord-api-types/v10';

export function stringOption(interaction: APIChatInputApplicationCommandInteraction, name: string): string | null {
  const option = interaction.data.options?.find((o) => o.name === name);
  if (option?.type !== ApplicationCommandOptionType.String) return null;
  const value = option.value.trim();
  return value ? value : null;
}

export function channelId(interaction: { channel?: { id: string }; channel_id?: string }): string | null {
  return interaction.channel?.id ?? interaction.channel_id ?? null;
}

/** A reply only the person who used the command sees. */
export function privateReply(content: string, extra: Record<string, unknown> = {}): APIInteractionResponse {
  return {
    type: InteractionResponseType.ChannelMessageWithSource,
    data: { content, flags: MessageFlags.Ephemeral, allowed_mentions: { parse: [] }, ...extra },
  };
}
