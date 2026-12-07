/**
 * EmDash needs the address people open the site at: passkeys are bound to its
 * hostname, and setup refuses to run without it. A Function sees its requests
 * as http://localhost:8080, so the address has to come from configuration.
 *
 * EMDASH_SITE_URL wins when you set it (your production URL or own domain).
 * Otherwise the deployment's own address, which the platform sets as
 * GIGADRIVE_URL, so a fresh `gigadrive deploy` works at the URL it prints.
 * EmDash reads the variable once, so this runs when the server starts.
 */
if (!process.env.EMDASH_SITE_URL && process.env.GIGADRIVE_URL) {
  process.env.EMDASH_SITE_URL = process.env.GIGADRIVE_URL;
}

export {};
