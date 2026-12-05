// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
  namespace App {
    interface Locals {
      /** Whether the request carries a valid session cookie for UPLOAD_PASSWORD. */
      signedIn: boolean;
    }
  }
}

export {};
