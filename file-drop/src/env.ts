import { defineEnvVars } from '@sveltejs/kit/env';

/** Treats an unset or empty variable as absent. */
const optional = (value: string | undefined) => value || undefined;

// Every variable the server reads. They come from $app/env/private, which SvelteKit fills from
// .env in development and from the process environment when the built app starts.
export const variables = defineEnvVars({
  UPLOAD_PASSWORD: {
    schema: optional,
    description: 'Password for uploading and for the Files page. Without it, uploads stay locked.',
  },
  MAX_UPLOAD_MB: {
    schema: (value) => {
      if (!value) return 100;
      const megabytes = Number(value);
      if (!Number.isFinite(megabytes) || megabytes <= 0) {
        throw new Error('MAX_UPLOAD_MB must be a positive number of megabytes');
      }
      return megabytes;
    },
    description: 'Largest file a person can upload, in megabytes. Defaults to 100.',
  },
  STORAGE_ENVIRONMENT: {
    schema: optional,
    description: 'Local development only: the environment whose bucket to use, such as "preview".',
  },
  GIGADRIVE_DATABASE_MAIN_URL: {
    schema: optional,
    description: 'Injected by Gigadrive Network. Locally, file:local.db.',
  },
  GIGADRIVE_DATABASE_MAIN_TOKEN: { schema: optional, description: 'Injected by Gigadrive Network.' },
  GIGADRIVE_CLIENT_ID: { schema: optional, description: "The Function's own credential, injected." },
  GIGADRIVE_CLIENT_SECRET: { schema: optional, description: "The Function's own credential, injected." },
  GIGADRIVE_APPLICATION_ID: { schema: optional, description: 'Injected by Gigadrive Network.' },
});
