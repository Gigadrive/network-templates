// /remind, /reminders and the reminder queue's consumer.
//
// /remind stores the reminder and sends one queue message delayed until it is due.
// When it comes due, the platform pushes that message to /queues/reminders, which
// posts the reminder in the channel it was set in. Cancelling deletes the scheduled
// message, and the stored status makes sure a cancelled reminder is never posted.

import { randomUUID } from 'node:crypto';
import { NonRetryableError, RetryLaterError } from '@gigadrive/sdk';
import {
  ActionRowBuilder,
  bold,
  ButtonBuilder,
  StringSelectMenuBuilder,
  subtext,
  time,
  TimestampStyles,
  userMention,
} from '@discordjs/builders';
import {
  type APIChatInputApplicationCommandInteraction,
  type APIInteractionResponse,
  type APIInteractionResponseCallbackData,
  type APIMessageComponentInteraction,
  ButtonStyle,
  ComponentType,
  InteractionResponseType,
  MessageFlags,
} from 'discord-api-types/v10';
import { config, REMINDER_MAX_SECONDS, REMINDER_MIN_SECONDS } from './config.js';
import {
  createReminder,
  getReminder,
  type Reminder,
  setReminderQueueMessage,
  setReminderStatus,
  settleReminder,
  upcomingReminders,
} from './db.js';
import { DiscordAPIError, describeDiscordError, discordApi, HTTPError, invoker, RateLimitError, truncate } from './discord.js';
import { channelId, privateReply, stringOption } from './options.js';
import { cancelScheduledReminder, type ReminderJob, scheduleReminder } from './queues.js';

const UNIT_SECONDS: Record<string, number> = {
  m: 60, min: 60, mins: 60, minute: 60, minutes: 60,
  h: 3600, hr: 3600, hrs: 3600, hour: 3600, hours: 3600,
  d: 86400, day: 86400, days: 86400,
  w: 604800, week: 604800, weeks: 604800,
};

/** Reads "20m", "2h", "1d12h", "1 week" or "90 minutes" as seconds; null when it is none of those. */
export function parseDuration(input: string): number | null {
  const text = input.trim().toLowerCase();
  const pattern = /(\d+)\s*([a-z]+)\s*/gy;
  let seconds = 0;
  let consumed = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const unit = UNIT_SECONDS[match[2]!];
    if (!unit) return null;
    seconds += Number(match[1]) * unit;
    consumed = pattern.lastIndex;
  }
  return consumed === text.length && seconds > 0 ? seconds : null;
}

const CANCEL_BUTTON = 'reminder:cancel:';
const CANCEL_SELECT = 'reminder:cancel-select';

export async function remind(interaction: APIChatInputApplicationCommandInteraction): Promise<APIInteractionResponse> {
  if (!config.botToken) {
    return privateReply('Reminders are not set up yet: the bot needs `DISCORD_BOT_TOKEN` to post them.');
  }
  const when = stringOption(interaction, 'in') ?? '';
  const text = stringOption(interaction, 'about');
  const channel = channelId(interaction);
  const seconds = parseDuration(when);
  if (!text || !channel) return privateReply('Tell me what to remind you about.');
  if (seconds === null) {
    return privateReply(`I could not read "${truncate(when, 20)}" as a time. Try \`20m\`, \`2h\`, \`1d12h\` or \`2w\`.`);
  }
  if (seconds < REMINDER_MIN_SECONDS || seconds > REMINDER_MAX_SECONDS) {
    return privateReply('A reminder can be from one minute to one year ahead.');
  }

  const user = invoker(interaction);
  const now = new Date();
  const reminder = { id: randomUUID(), userId: user.id, channelId: channel, text, dueAt: new Date(now.getTime() + seconds * 1000), createdAt: now };
  await createReminder(reminder);
  const queueMessageId = await scheduleReminder({ reminderId: reminder.id }, reminder.dueAt, deliverReminder);
  await setReminderQueueMessage(reminder.id, queueMessageId);

  const cancelButton = new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel('Cancel reminder').setCustomId(`${CANCEL_BUTTON}${reminder.id}`);
  return privateReply(
    `I'll remind you ${time(reminder.dueAt, TimestampStyles.RelativeTime)}, on ${time(reminder.dueAt, TimestampStyles.LongDateTime)}:\n> ${text}`,
    { components: [new ActionRowBuilder<ButtonBuilder>().addComponents(cancelButton).toJSON()] }
  );
}

/** The private list behind /reminders, with a menu that cancels one. */
async function reminderList(userId: string, notice?: string): Promise<APIInteractionResponseCallbackData> {
  const upcoming = await upcomingReminders(userId, 25);
  const lines = upcoming.map((r) => `${time(r.dueAt, TimestampStyles.RelativeTime)} · ${truncate(r.text, 120)}`);
  const body = upcoming.length ? `**Your upcoming reminders**\n${lines.join('\n')}` : 'You have no upcoming reminders. Set one with `/remind`.';
  return {
    content: notice ? `${notice}\n\n${body}` : body,
    allowed_mentions: { parse: [] },
    components: upcoming.length
      ? [
          new ActionRowBuilder<StringSelectMenuBuilder>()
            .addComponents(
              new StringSelectMenuBuilder()
                .setCustomId(CANCEL_SELECT)
                .setPlaceholder('Cancel a reminder…')
                .addOptions(
                  upcoming.map((r) => ({
                    label: truncate(r.text, 100),
                    value: r.id,
                    description: `Due ${r.dueAt.toUTCString().slice(5, 22)} UTC`,
                  }))
                )
            )
            .toJSON(),
        ]
      : [],
  };
}

export async function listReminders(interaction: APIChatInputApplicationCommandInteraction): Promise<APIInteractionResponse> {
  return {
    type: InteractionResponseType.ChannelMessageWithSource,
    data: { ...(await reminderList(invoker(interaction).id)), flags: MessageFlags.Ephemeral },
  };
}

async function cancel(reminderId: string, userId: string): Promise<Reminder | null> {
  const reminder = await getReminder(reminderId);
  if (!reminder || !(await settleReminder(reminderId, 'cancelled', userId))) return null;
  if (reminder.queueMessageId) {
    // The stored status already stops the reminder; deleting the message only tidies the queue.
    await cancelScheduledReminder(reminder.queueMessageId).catch((error) => console.warn('Could not delete the scheduled message:', error));
  }
  return reminder;
}

/** Handles the cancel button and the cancel menu. Returns null for custom IDs that are not ours. */
export async function reminderComponent(interaction: APIMessageComponentInteraction): Promise<APIInteractionResponse | null> {
  const userId = invoker(interaction).id;
  const id = interaction.data.custom_id;

  if (id.startsWith(CANCEL_BUTTON)) {
    const cancelled = await cancel(id.slice(CANCEL_BUTTON.length), userId);
    return {
      type: InteractionResponseType.UpdateMessage,
      data: {
        content: cancelled ? `Cancelled. I won't remind you about this:\n> ${cancelled.text}` : 'This reminder was already sent or cancelled.',
        components: [],
        allowed_mentions: { parse: [] },
      },
    };
  }

  if (id === CANCEL_SELECT && interaction.data.component_type === ComponentType.StringSelect) {
    const reminderId = interaction.data.values[0] ?? '';
    const cancelled = await cancel(reminderId, userId);
    const notice = cancelled ? `Cancelled "${truncate(cancelled.text, 120)}".` : 'That reminder was already sent or cancelled.';
    return { type: InteractionResponseType.UpdateMessage, data: await reminderList(userId, notice) };
  }

  return null;
}

/**
 * The consumer: posts one due reminder. Claiming it first (pending to sent) keeps a
 * repeated delivery from posting twice, and a failure a retry can fix puts it back.
 */
export async function deliverReminder({ reminderId }: ReminderJob) {
  const reminder = await getReminder(reminderId);
  if (!reminder || reminder.status !== 'pending') return; // cancelled, or already posted
  if (!config.botToken) throw new NonRetryableError('DISCORD_BOT_TOKEN is not set, so the reminder cannot be posted.');
  if (!(await settleReminder(reminder.id, 'sent'))) return;

  const message = {
    content: `${bold('Reminder')} for ${userMention(reminder.userId)}: ${reminder.text}\n${subtext(`Set ${time(reminder.createdAt, TimestampStyles.RelativeTime)}`)}`,
    allowed_mentions: { users: [reminder.userId] },
  };
  const api = discordApi(config.botToken);

  try {
    try {
      await api.channels.createMessage(reminder.channelId, message);
    } catch (error) {
      // The bot was removed from the channel or lost access to it: send the reminder privately instead.
      if (!(error instanceof DiscordAPIError) || (error.status !== 403 && error.status !== 404)) throw error;
      const dm = await api.users.createDM(reminder.userId);
      await api.channels.createMessage(dm.id, message);
    }
  } catch (error) {
    if (error instanceof RateLimitError) {
      await setReminderStatus(reminder.id, 'pending');
      throw new RetryLaterError(Math.max(1, Math.ceil(error.retryAfter / 1000)));
    }
    if (error instanceof DiscordAPIError && error.status >= 400 && error.status < 500) {
      // A refused token, or a user the bot cannot message: retrying will not change Discord's answer.
      await setReminderStatus(reminder.id, 'failed');
      throw new NonRetryableError(describeDiscordError(error));
    }
    await setReminderStatus(reminder.id, 'pending');
    // A 5xx or a network error: the queue retries with backoff.
    throw error instanceof HTTPError || error instanceof DiscordAPIError ? new Error(describeDiscordError(error)) : error;
  }
}
