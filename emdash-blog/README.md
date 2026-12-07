# EmDash blog

A blog you write in the EmDash admin, with posts, topics, search, an RSS feed and images kept in a
storage bucket.

![The blog's home page: a lead post about the Bohuslän coast with a large photo, and the next post below it](screenshot.png)

## What it shows off

- [Astro](https://docs.gigadrive.de/network/frameworks/astro) with the Node adapter and
  [EmDash](https://github.com/emdash-cms/emdash), the CMS that runs as an Astro integration. The
  whole site, the admin included, is one Serverless Function.
- [Databases](https://docs.gigadrive.de/network/databases/libsql-client): EmDash's content, users,
  settings, full-text search index and the sign-in sessions live in the `main` database. The build
  runs EmDash's migrations against it.
- [File Storage](https://docs.gigadrive.de/network/file-storage/uploading-objects): images you upload
  in the admin go to the private `media` bucket through `@gigadrive/sdk`, with the Function's
  [own credential](https://docs.gigadrive.de/network/oidc-federation/using-the-sdk), so there is no
  storage key to create. Readers get them through EmDash's media route, resized to WebP for the size
  the page shows.
- [Cron jobs](https://docs.gigadrive.de/network/functions/cron-jobs): every five minutes the
  platform calls `/api/scheduled`, which publishes posts whose scheduled time has passed.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/emdash-blog
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. The first deployment creates the `main`
database and the `media` bucket, and the build creates EmDash's tables. The public site is up
straight away and shows an empty home page.

### Set the variables, then deploy again

Once the application exists, add these in the [console](https://console.gigadrive.de): open the
application's **Settings**, then **Variables**, and add each one to the environment you deploy to,
with **Secret** ticked for the two secrets.

- `EMDASH_ENCRYPTION_KEY`: run `pnpm exec emdash secrets generate` (after `pnpm install`) and paste
  the value.
- `CRON_SECRET`: any long random string, such as the output of `openssl rand -hex 32`.
- `EMDASH_SITE_URL`: the address readers use, such as `https://blog.example.com`. Set it before you
  create the admin account, for the reason below.

From the CLI, the same is
`npx gigadrive@latest env set CRON_SECRET=<value> --sensitive --env <environment ID>`, where
`--env` takes the environment's ID, not its name. Variables reach the next deployment, so deploy
again:

```bash
npx gigadrive@latest deploy
```

### Create the admin account

Open `/_emdash/admin` on the site. The setup asks for the site's title, your name and email, and a
passkey (Touch ID, Windows Hello, a phone or a security key). There is no password. Choose
**Sample content** to start with an About page and three topics.

A passkey belongs to one hostname, the one in `EMDASH_SITE_URL`. Without that variable the app uses
the deployment's own address (`GIGADRIVE_URL`), which is fine for a first look, but every
`gigadrive deploy` gets a new address and the passkey will not sign you in on the next one. For a
blog you keep, set `EMDASH_SITE_URL` to the stable address first and run the setup there.

The site starts in staging, hidden from search engines, until you switch it live under **Settings**
in the admin.

### Production and scheduled posts

To run it in Production on your own domain, put this directory in a repository of your own and
import it in the console (Import from Git): pushes to `main` then deploy to Production and other
branches to Preview. Set the three variables on the Production environment too, with
`EMDASH_SITE_URL` set to your domain.

Cron jobs run only for Production deployments. On Preview, EmDash's own timer publishes a scheduled
post only while the Function is serving requests, so a post scheduled for a quiet hour goes live
late.

## Environment variables

| Variable                        | What it is for                                                                                                                       | Created after the first deploy |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| `EMDASH_SITE_URL`               | The address readers use. Passkeys are bound to its hostname, and the feed and share links use it. Defaults to the deployment's address. | Yes, before the admin setup    |
| `EMDASH_ENCRYPTION_KEY`         | Encrypts the settings EmDash stores as secrets. Generate it with `pnpm exec emdash secrets generate`.                                 | Yes                            |
| `CRON_SECRET`                   | The bearer token the cron job sends to `/api/scheduled`. Without it the route refuses every request.                                 | Yes                            |
| `GIGADRIVE_DATABASE_MAIN_URL`   | The `main` database. Injected by the platform; locally `file:./data/emdash.db`.                                                      | Set by the platform            |
| `GIGADRIVE_DATABASE_MAIN_TOKEN` | The token for that database. Injected by the platform; not needed for a local file.                                                  | Set by the platform            |
| `GIGADRIVE_STORAGE_MEDIA_SLUG`  | The `media` bucket. Injected by the platform; without it uploads go to `data/uploads`.                                               | Set by the platform            |
| `GIGADRIVE_URL`                 | The deployment's own address, used when `EMDASH_SITE_URL` is not set. Injected by the platform.                                      | Set by the platform            |

The SDK also reads `GIGADRIVE_CLIENT_ID`, `GIGADRIVE_CLIENT_SECRET` and `GIGADRIVE_APPLICATION_ID`,
which the platform injects into every deployed Function. You never set them.

## Run it locally

```bash
pnpm install
cp .env.example .env
pnpm exec emdash secrets generate   # paste the value into EMDASH_ENCRYPTION_KEY in .env
pnpm build
pnpm start
```

`pnpm build` creates `data/emdash.db` and its tables, and `pnpm start` serves the site on
<http://localhost:4321>. Open <http://localhost:4321/_emdash/admin> to run the setup; uploaded
images go to `data/uploads`. For editing the theme, `pnpm dev` serves the same site with reloads.
To start over, delete `data/`.

### Sign-in

EmDash signs you in with a passkey and keeps the session in the database, in the `app_sessions`
table. The cookie is `__Host-emdash-session` on the deployed site, and a session ends 7 days after
sign-in whatever the browser keeps. EmDash refuses state-changing admin requests sent from another
site. There is no shared password to change: disabling or removing a user under **Users** in the
admin ends that user's sessions on their next request.

## How it works

- `astro.config.mjs`: Astro in server mode on the Node adapter, the session store, and EmDash with
  the database and storage below
- `src/platform/database.ts`: connects EmDash to the `main` database, read when the Function starts
- `src/platform/storage.ts`: the `media` bucket through `@gigadrive/sdk`, or `data/uploads` locally
- `src/platform/session-driver.ts`: sessions in `app_sessions`, with a 7-day limit
- `src/platform/site-url.ts`: falls back to the deployment's address when `EMDASH_SITE_URL` is unset
- `scripts/migrate.mjs`: runs after `astro build` and applies EmDash's pending migrations
- `seed/seed.json`: the post and page collections, the `topic` taxonomy and the sample About page
- `src/pages/`: the home page, posts, topics, search, pages, `rss.xml` and `api/scheduled`
- `src/styles/site.css`: the theme

A reader's request reaches the Function, which loads the post from the database and renders the page.
An image in a post points at `/_emdash/api/media/file/<key>` (or Astro's `/_image` for a resized
copy), which the Function reads from the bucket; the CDN caches it after the first request. In the
admin, an upload goes through the Function into the bucket, so one file can be at most 6 MiB.
