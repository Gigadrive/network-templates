// Everything the bot reads from its environment, parsed once at startup.

function read(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

export const config = {
  /** Checks that each request to /interactions really comes from Discord. Nothing is answered without it. */
  publicKey: read('DISCORD_PUBLIC_KEY'),
  /** Shown on the setup page for the install link, and used by `pnpm register`. */
  applicationId: read('DISCORD_APPLICATION_ID'),
  /** Posts reminders, and registers the slash commands. */
  botToken: read('DISCORD_BOT_TOKEN'),
  /** An application API key with the `network:ai_gateway:chat` scope, for /ask. */
  aiClientId: read('AI_GATEWAY_CLIENT_ID'),
  aiClientSecret: read('AI_GATEWAY_CLIENT_SECRET'),
  askModel: read('ASK_MODEL') ?? 'openai/gpt-4.1-mini',
  /**
   * Inside a deployment, deferred work goes through the queues. On your machine
   * there is no queue to push it back, so it runs in the same process.
   */
  onPlatform: Boolean(process.env.GIGADRIVE_DEPLOYMENT_ID),
};

/** How many /ask questions one person may ask per UTC day, so one server cannot spend your whole budget. */
export const ASK_DAILY_LIMIT = 20;

/** The longest answer /ask asks the model for, in tokens. Discord shows at most 2,000 characters. */
export const ASK_MAX_TOKENS = 500;

/** Reminders reach from one minute to one year ahead, the furthest a queue message can be delayed. */
export const REMINDER_MIN_SECONDS = 60;
export const REMINDER_MAX_SECONDS = 365 * 24 * 60 * 60;

/** Discord's own limit for a message. */
export const MESSAGE_MAX_CHARS = 2000;
