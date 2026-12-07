// Async standups: everyone posts with /standup whenever suits them, two schedules
// in gigadrive.yaml nudge the channel in the morning and post the digest later,
// and the AI Gateway, when a key is set, adds a two-line summary on top.

import { aiEnabled, complete, SLACK_FORMAT } from './ai.js';
import { config } from './config.js';
import { saveStandup, setStandupChannel, standupChannels, standupsFor } from './db.js';
import type { Job } from './jobs.js';
import { context, escape, postMessage, respond, section, type Block } from './slack.js';
import { localDay } from './when.js';

type JobOf<K extends Job['kind']> = Extract<Job, { kind: K }>;

const today = () => localDay(new Date(), config.timeZone);

function dayLabel(day: string) {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
}

export async function saveUpdate(job: JobOf<'standup.save'>) {
  await saveStandup(job.origin.teamId, job.origin.userId, today(), job.text);
  const channels = await standupChannels();
  const target = channels.find((channel) => channel.teamId === job.origin.teamId);
  await respond(job.origin.responseUrl, {
    text: target
      ? `Saved. Your update goes out in today's digest in <#${target.channelId}>. Run \`/standup\` again to replace it.`
      : 'Saved. No digest channel is set yet: run `/standup here` in the channel the digest should go to.',
  });
}

export async function showUpdates(job: JobOf<'standup.show'>) {
  const updates = await standupsFor(job.origin.teamId, today());
  await respond(job.origin.responseUrl, {
    text: updates.length === 1 ? '1 update today.' : `${updates.length} updates today.`,
    blocks: updates.length
      ? [section(`*Updates so far, ${dayLabel(today())}*`), ...updates.map((update) => section(`*<@${update.userId}>*\n${escape(update.text)}`))]
      : [section('Nobody has posted an update today. Post yours with `/standup` followed by what you did, what is next and what is blocking you.')],
  });
}

export async function chooseChannel(job: JobOf<'standup.channel'>) {
  await setStandupChannel(job.origin.teamId, job.origin.channelId);
  await respond(job.origin.responseUrl, {
    inChannel: true,
    text: `<@${job.origin.userId}> moved standups to this channel: a nudge each weekday morning, then the digest of everyone's \`/standup\` updates.`,
  });
}

export async function nudge(): Promise<'done' | 'skipped'> {
  const channels = await standupChannels();
  for (const { channelId } of channels) {
    await postMessage(channelId, {
      text: 'Standup time. Post your update with /standup: what you did, what is next, anything blocking you.',
      blocks: [
        section('*Standup time.* Post your update with `/standup`: what you did, what is next, anything blocking you.'),
        context('Updates go out together in the digest later this morning. `/standup` again replaces yours.'),
      ],
    });
  }
  return channels.length ? 'done' : 'skipped';
}

async function summarize(updates: { userId: string; text: string }[]): Promise<string | null> {
  if (!aiEnabled() || updates.length < 2) return null;
  return complete(
    [
      {
        role: 'system',
        content: `Summarize a team's standup updates in at most three bullet points: what the team is working on, and every blocker with who has it. ${SLACK_FORMAT} Mention people as <@ID>.`,
      },
      { role: 'user', content: updates.map((update) => `<@${update.userId}>: ${update.text}`).join('\n\n') },
    ],
    { maxTokens: 300 }
  );
}

export async function digest(): Promise<'done' | 'skipped'> {
  const channels = await standupChannels();
  const day = today();
  for (const { teamId, channelId } of channels) {
    const updates = await standupsFor(teamId, day);
    const blocks: Block[] = [section(`*Standup, ${dayLabel(day)}*`)];
    if (updates.length === 0) {
      blocks.push(context('Nobody posted an update today.'));
    } else {
      const summary = await summarize(updates);
      if (summary) blocks.push(section(summary), { type: 'divider' });
      // A message holds 50 blocks; a team larger than that gets the first 45 and a count.
      for (const update of updates.slice(0, 45)) blocks.push(section(`*<@${update.userId}>*\n${escape(update.text)}`));
      if (updates.length > 45) blocks.push(context(`And ${updates.length - 45} more. Run \`/standup\` to see them all.`));
    }
    await postMessage(channelId, { text: `Standup, ${dayLabel(day)}: ${updates.length === 1 ? '1 update' : `${updates.length} updates`}`, blocks });
  }
  return channels.length ? 'done' : 'skipped';
}
