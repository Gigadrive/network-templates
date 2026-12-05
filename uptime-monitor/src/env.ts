import { defineEnvVars } from '@sveltejs/kit/env';

/** Treats an unset or empty variable as absent. */
const optional = (value: string | undefined) => value || undefined;

// Every variable the server reads. They come from $app/env/private, which SvelteKit fills from
// .env in development and from the process environment when the built app starts.
export const variables = defineEnvVars({
  ADMIN_PASSWORD: {
    schema: optional,
    description: 'Password for /admin, where monitors are added and removed. Without it, /admin stays locked.',
  },
  STATUS_PAGE_TITLE: {
    schema: (value) => value?.trim() || 'Service status',
    description: 'Heading of the public status page. Defaults to "Service status".',
  },
  GIGADRIVE_DATABASE_MAIN_URL: {
    schema: optional,
    description: 'Injected by Gigadrive Network. Locally, file:local.db.',
  },
  GIGADRIVE_DATABASE_MAIN_TOKEN: { schema: optional, description: 'Injected by Gigadrive Network.' },
  GIGADRIVE_DEPLOYMENT_ID: {
    schema: optional,
    description: 'Injected by Gigadrive Network. Its absence means the app runs locally, with no queue.',
  },
});
