import { GigadriveClient } from '@gigadrive/sdk';
import {
  GIGADRIVE_APPLICATION_ID,
  GIGADRIVE_CLIENT_ID,
  GIGADRIVE_CLIENT_SECRET,
  STORAGE_ENVIRONMENT,
} from '$app/env/private';

/** The private bucket declared under services.storage in gigadrive.yaml. */
export const BUCKET = 'files';

let client: GigadriveClient | undefined;

/**
 * A client that acts as this deployment. Inside a Function the platform injects the credential and
 * the application ID, and the credential already knows its environment. Locally they come from .env.
 */
export function storage(): GigadriveClient {
  client ??= new GigadriveClient({
    clientId: GIGADRIVE_CLIENT_ID,
    clientSecret: GIGADRIVE_CLIENT_SECRET,
    applicationId: GIGADRIVE_APPLICATION_ID,
  });
  return client;
}

/** A deployed Function leaves the environment out; an API key on your machine has to name it. */
export function inEnvironment(): { environment?: string } {
  return STORAGE_ENVIRONMENT ? { environment: STORAGE_ENVIRONMENT } : {};
}
