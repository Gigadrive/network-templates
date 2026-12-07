// /poll and its buttons. Every vote is a row in the database, and each press
// answers by redrawing the poll message with the new tally, inside Discord's
// three seconds, with no queue needed.

import { randomUUID } from 'node:crypto';
import {
  type APIActionRowComponent,
  type APIButtonComponent,
  type APIChatInputApplicationCommandInteraction,
  type APIInteractionResponse,
  type APIMessageComponentInteraction,
  ButtonStyle,
  ComponentType,
  InteractionResponseType,
  PermissionFlagsBits,
} from 'discord-api-types/v10';
import { closePoll, createPoll, getPoll, type Poll, type Tally, tally, toggleVote } from './db.js';
import { invoker } from './discord.js';
import { privateReply, stringOption } from './options.js';

const VOTE = 'poll:vote:';
const END = 'poll:end:';
const BAR_WIDTH = 16;

function render(poll: Poll, { counts, total }: Tally) {
  const closed = poll.closedAt !== null;
  const best = Math.max(...counts);
  const lines = poll.options.map((option, i) => {
    const votes = counts[i] ?? 0;
    const share = total ? votes / total : 0;
    const filled = Math.round(share * BAR_WIDTH);
    const label = closed && votes === best && votes > 0 ? `**${option}**` : option;
    return `${label}\n\`${'█'.repeat(filled)}${'░'.repeat(BAR_WIDTH - filled)}\` ${votes} · ${Math.round(share * 100)}%`;
  });
  const votesText = `${total} ${total === 1 ? 'vote' : 'votes'}`;
  const footer = closed ? `-# Final results · ${votesText} · asked by <@${poll.authorId}>` : `-# ${votesText} · asked by <@${poll.authorId}> · press an answer again to take your vote back`;

  const components: APIActionRowComponent<APIButtonComponent>[] = closed
    ? []
    : [
        {
          type: ComponentType.ActionRow,
          components: poll.options.map((option, i) => ({
            type: ComponentType.Button,
            style: ButtonStyle.Primary,
            label: option,
            custom_id: `${VOTE}${poll.id}:${i}`,
          })),
        },
        {
          type: ComponentType.ActionRow,
          components: [{ type: ComponentType.Button, style: ButtonStyle.Secondary, label: 'End poll', custom_id: `${END}${poll.id}` }],
        },
      ];

  return {
    content: `## ${poll.question}\n${lines.join('\n')}\n${footer}`,
    components,
    // The footer names the asker without pinging them on every vote.
    allowed_mentions: { parse: [] },
  };
}

export async function startPoll(interaction: APIChatInputApplicationCommandInteraction): Promise<APIInteractionResponse> {
  const question = stringOption(interaction, 'question');
  const options = ['option1', 'option2', 'option3', 'option4', 'option5']
    .map((name) => stringOption(interaction, name))
    .filter((value): value is string => value !== null);
  const unique = [...new Set(options)];
  if (!question || unique.length < 2) return privateReply('A poll needs a question and at least two different answers.');

  const poll: Poll = { id: randomUUID(), question, options: unique, authorId: invoker(interaction).id, closedAt: null };
  await createPoll(poll);
  return { type: InteractionResponseType.ChannelMessageWithSource, data: render(poll, { counts: unique.map(() => 0), total: 0 }) };
}

/** Whoever asked can end the poll, and so can anyone allowed to manage messages in the channel. */
function mayEnd(interaction: APIMessageComponentInteraction, poll: Poll): boolean {
  if (invoker(interaction).id === poll.authorId) return true;
  const permissions = interaction.member?.permissions;
  return permissions !== undefined && (BigInt(permissions) & PermissionFlagsBits.ManageMessages) !== 0n;
}

/** Handles the answer and End poll buttons. Returns null for custom IDs that are not ours. */
export async function pollComponent(interaction: APIMessageComponentInteraction): Promise<APIInteractionResponse | null> {
  const id = interaction.data.custom_id;
  const isVote = id.startsWith(VOTE);
  if (!isVote && !id.startsWith(END)) return null;

  const [pollId = '', index = ''] = id.slice(isVote ? VOTE.length : END.length).split(':');
  const poll = await getPoll(pollId);
  if (!poll) return privateReply('This poll no longer exists.');

  if (poll.closedAt) {
    return { type: InteractionResponseType.UpdateMessage, data: render(poll, await tally(poll)) };
  }

  if (isVote) {
    const optionIndex = Number(index);
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= poll.options.length) return privateReply('That answer is not part of this poll.');
    await toggleVote(poll.id, invoker(interaction).id, optionIndex);
  } else {
    if (!mayEnd(interaction, poll)) return privateReply('Only the person who asked, or someone who can manage messages here, can end this poll.');
    await closePoll(poll.id);
    poll.closedAt = new Date();
  }
  return { type: InteractionResponseType.UpdateMessage, data: render(poll, await tally(poll)) };
}
