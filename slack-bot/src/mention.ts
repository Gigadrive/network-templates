// @bot in a channel: answer in the thread through the AI Gateway. In a thread, the
// thread so far is the context, so "@bot sum this up" works. Without an AI key, the
// bot answers with what it can do.

import { aiEnabled, complete, SLACK_FORMAT } from './ai.js';
import type { Job } from './jobs.js';
import { postMessage, threadMessages } from './slack.js';

type MentionJob = Extract<Job, { kind: 'mention' }>;

const HELP = [
  'Here is what I can do:',
  '• `/later in 30m check the deploy` reminds you, `/later here friday 16:00 retro` reminds this channel, `/later list` shows what is coming',
  '• `/standup Shipped the export, today the import, no blockers` saves your update for the daily digest',
  '• `/standup here` sends the morning nudge and the digest to this channel',
].join('\n');

/** Removes the leading <@U123> mention so the model sees the question. */
const stripMentions = (text: string) => text.replace(/<@[A-Z0-9]+>/g, '').trim();

export async function answerMention(job: MentionJob) {
  const threadTs = job.threadTs ?? job.ts;
  const question = stripMentions(job.text);

  if (!aiEnabled() || /^(help|\?)?$/i.test(question)) {
    await postMessage(job.channelId, { text: HELP, threadTs });
    return;
  }

  // The thread so far, when the mention is a reply. The bot's own answers count as assistant turns.
  const history = job.threadTs ? await threadMessages(job.channelId, job.threadTs) : [];
  const earlier = history
    .filter((message) => message.text && message.ts !== job.ts)
    .slice(-25)
    .map((message) =>
      message.bot_id
        ? { role: 'assistant' as const, content: message.text! }
        : { role: 'user' as const, content: `<@${message.user ?? 'someone'}>: ${stripMentions(message.text!)}` }
    );

  const answer = await complete(
    [
      {
        role: 'system',
        content: `You are a helpful assistant in a team's Slack workspace. People mention you in channels and threads. ${SLACK_FORMAT} Refer to people as <@ID> exactly as they appear.`,
      },
      ...earlier,
      { role: 'user', content: `<@${job.userId}>: ${question}` },
    ],
    { user: `slack-${job.teamId}-${job.userId}` }
  );

  await postMessage(job.channelId, { text: answer || 'I have no answer to that.', threadTs });
}
