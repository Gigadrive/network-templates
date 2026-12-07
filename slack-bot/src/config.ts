// Everything the bot reads from its environment, read once at startup.

function read(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

function readTimeZone(): string {
  const zone = read('TEAM_TIMEZONE') ?? 'Europe/Berlin';
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
    return zone;
  } catch {
    console.error(`TEAM_TIMEZONE "${zone}" is not an IANA time zone; using Europe/Berlin.`);
    return 'Europe/Berlin';
  }
}

export const config = {
  /** Basic Information > App Credentials > Signing Secret. Every Slack request is checked against it. */
  signingSecret: read('SLACK_SIGNING_SECRET'),
  /** OAuth & Permissions > Bot User OAuth Token (xoxb-...). The queue consumer posts with it. */
  botToken: read('SLACK_BOT_TOKEN'),
  /** An application API key for the AI Gateway. Without it, mentions get the help text. */
  aiClientId: read('AI_GATEWAY_CLIENT_ID'),
  aiClientSecret: read('AI_GATEWAY_CLIENT_SECRET'),
  aiModel: read('AI_MODEL') ?? 'openai/gpt-4o-mini',
  /** How /later reads "at 14:30" and which day a standup update belongs to. */
  timeZone: readTimeZone(),
  /**
   * Inside a deployment every job goes through the queue. On your machine there is
   * no queue to push deliveries back, so jobs run in the same process instead.
   */
  onPlatform: Boolean(process.env.GIGADRIVE_DEPLOYMENT_ID),
};

/** The queue declared in gigadrive.yaml, and the path its messages are pushed to. */
export const QUEUE_NAME = 'slack';
export const CONSUMER_PATH = '/queues/slack';

/** Slack sends small payloads; anything larger than this is not from Slack. */
export const MAX_BODY_BYTES = 256 * 1024;

/** The longest /standup update the bot keeps. */
export const MAX_STANDUP_CHARS = 2500;

/** Slack refuses a request older than five minutes, and so do we. */
export const SIGNATURE_MAX_AGE_SECONDS = 5 * 60;
