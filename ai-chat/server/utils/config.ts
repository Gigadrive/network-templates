// Everything the app reads from its environment, in one place. Values are read per request,
// so a variable changed in the console takes effect with the next deployment.

const DEFAULT_MODELS = ['openai/gpt-4o-mini', 'anthropic/claude-haiku-4-5', 'google/gemini-3.5-flash'];
const DEFAULT_ALLOWANCE = 100_000;

export function chatPassword(): string | undefined {
  const value = process.env.CHAT_PASSWORD?.trim();
  return value ? value : undefined;
}

export function monthlyTokenAllowance(): number {
  const parsed = Number.parseInt(process.env.MONTHLY_TOKEN_ALLOWANCE ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_ALLOWANCE;
}

export function availableModels(): { models: string[]; defaultModel: string } {
  const fromEnv = (process.env.AI_MODELS ?? '')
    .split(',')
    .map((model) => model.trim())
    .filter((model) => model.length > 0);
  const models = fromEnv.length > 0 ? [...new Set(fromEnv)] : DEFAULT_MODELS;
  const requested = process.env.AI_DEFAULT_MODEL?.trim();
  const defaultModel = requested && models.includes(requested) ? requested : models[0]!;
  return { models, defaultModel };
}
