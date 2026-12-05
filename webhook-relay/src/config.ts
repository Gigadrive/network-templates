// Everything the relay reads from its environment, parsed once at startup.

export const SOURCES = ['stripe', 'github', 'generic'] as const;
export type Source = (typeof SOURCES)[number];

export function isSource(value: string): value is Source {
  return (SOURCES as readonly string[]).includes(value);
}

export const SOURCE_LABELS: Record<Source, string> = { stripe: 'Stripe', github: 'GitHub', generic: 'Generic' };

/** The variable that holds each source's signing secret. */
export const SECRET_VARIABLES: Record<Source, string> = {
  stripe: 'STRIPE_WEBHOOK_SECRET',
  github: 'GITHUB_WEBHOOK_SECRET',
  generic: 'GENERIC_WEBHOOK_SECRET',
};

/** A queue message holds at most 1 MiB, so that is the largest webhook the relay accepts. */
export const MAX_BODY_BYTES = 1024 * 1024;

/** The queue declared in gigadrive.yaml, and the path its messages are pushed to. */
export const QUEUE_NAME = 'webhooks';
export const CONSUMER_PATH = '/queues/webhooks';

/** Keep in step with `maxAttempts` in gigadrive.yaml: the delivery that reaches it is the last one. */
export const MAX_ATTEMPTS = 10;

/** How long one destination gets to answer before the attempt counts as failed. */
export const FORWARD_TIMEOUT_MS = 10_000;

function readSecret(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

/**
 * `{self}` in RELAY_DESTINATIONS stands for this deployment's own address, so the
 * built-in test destination keeps working when a new deployment gets a new hostname.
 * Deployments receive it as GIGADRIVE_URL.
 */
const SELF_ORIGIN = process.env.GIGADRIVE_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;

function parseDestinations(raw: string | undefined): { destinations: Record<Source, string[]>; error: string | null } {
  const destinations: Record<Source, string[]> = { stripe: [], github: [], generic: [] };
  if (!raw?.trim()) return { destinations, error: null };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { destinations, error: 'RELAY_DESTINATIONS is not valid JSON.' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { destinations, error: 'RELAY_DESTINATIONS must be a JSON object that maps a source to its URLs.' };
  }

  for (const [key, value] of Object.entries(parsed)) {
    if (!isSource(key)) {
      return { destinations, error: `RELAY_DESTINATIONS names an unknown source "${key}".` };
    }
    const list: unknown = typeof value === 'string' ? [value] : value;
    if (!Array.isArray(list) || list.some((url) => typeof url !== 'string')) {
      return { destinations, error: `RELAY_DESTINATIONS.${key} must be a URL or a list of URLs.` };
    }
    const urls = (list as string[]).map((url) => url.replaceAll('{self}', SELF_ORIGIN));
    for (const url of urls) {
      if (!URL.canParse(url) || !['http:', 'https:'].includes(new URL(url).protocol)) {
        return { destinations, error: `RELAY_DESTINATIONS.${key} has an invalid URL: ${url}` };
      }
    }
    destinations[key] = [...new Set(urls)];
  }
  return { destinations, error: null };
}

const { destinations, error: destinationsError } = parseDestinations(process.env.RELAY_DESTINATIONS);
if (destinationsError) console.error(destinationsError);

export const config = {
  secrets: {
    stripe: readSecret(SECRET_VARIABLES.stripe),
    github: readSecret(SECRET_VARIABLES.github),
    generic: readSecret(SECRET_VARIABLES.generic),
  } satisfies Record<Source, string | null>,
  destinations,
  destinationsError,
  adminPassword: readSecret('ADMIN_PASSWORD'),
  relaySigningSecret: readSecret('RELAY_SIGNING_SECRET'),
  /**
   * Inside a deployment the relay queues every event. On your machine there is
   * no queue to push deliveries back, so events are forwarded straight away.
   */
  onPlatform: Boolean(process.env.GIGADRIVE_DEPLOYMENT_ID),
};

/** A source accepts webhooks once it has a signing secret and at least one destination. */
export function isConfigured(source: Source): boolean {
  return config.secrets[source] !== null && config.destinations[source].length > 0;
}
