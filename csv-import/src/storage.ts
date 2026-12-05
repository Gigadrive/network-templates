import { GigadriveClient } from '@gigadrive/sdk';
import { config } from './config.js';

/** The private bucket declared under services.storage in gigadrive.yaml. */
export const BUCKET = 'imports';

/**
 * A client that acts as this deployment. Inside a Function the platform injects the credential
 * and the application ID, and the credential already knows its environment. Locally they come
 * from .env (an API key and your application's ID).
 */
let client: GigadriveClient | undefined;

export function gigadrive(): GigadriveClient {
  // Created on first use: the constructor throws when no credential is set, and the sign-in
  // and job pages should still work on a machine that has none.
  client ??= new GigadriveClient({
    clientId: process.env.GIGADRIVE_CLIENT_ID,
    clientSecret: process.env.GIGADRIVE_CLIENT_SECRET,
    applicationId: process.env.GIGADRIVE_APPLICATION_ID,
  });
  return client;
}

/** A deployed Function leaves the environment out; an API key on your machine has to name it. */
export const inEnvironment = (): { environment?: string } =>
  config.storageEnvironment ? { environment: config.storageEnvironment } : {};
