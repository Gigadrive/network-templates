# Link shortener

Short links with a click count per day, managed from an admin page behind a password.

![The admin page with six short links, their click totals and a 14-day bar chart each](screenshot.png)

## What it shows off

- [Serverless Functions](https://docs.gigadrive.de/network/frameworks/nextjs): the whole Next.js app
  runs as one Function. A visit to `/<slug>` looks the link up, answers with a redirect, and writes
  the click only after the response has gone out (`after()`), so the visitor never waits for it.
- [Databases](https://docs.gigadrive.de/network/databases/drizzle): a SQLite database named `main`,
  declared in `gigadrive.yaml` and used through Drizzle. Each environment has its own, so Preview
  never touches your Production links
  ([Environments and forks](https://docs.gigadrive.de/network/databases/environments-and-forks)).
  Migrations run in the build.
- [Cron jobs](https://docs.gigadrive.de/network/functions/cron-jobs#cron-jobs-for-nextjs): a `crons`
  entry calls `/api/cron/rollup` at 00:05 UTC every night. It folds the previous days' raw clicks
  into one row per link and day, and checks the request against `CRON_SECRET`.
- [Static assets](https://docs.gigadrive.de/network/cdn-and-edge/static-assets): the admin page's
  scripts and styles under `/_next/static/` are served from the CDN as immutable files, without
  invoking the Function. This is Next.js's default behaviour on Gigadrive Network; nothing is
  configured for it.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/link-shortener
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. The first deployment creates the Preview
database, empty, and the build migrates it (`Databases ready: main (1 created)` in the build log).

The admin page stays locked until you set a password. Now that the application exists, set both
variables and deploy again:

```bash
npx gigadrive@latest env set ADMIN_PASSWORD=<a long password>
npx gigadrive@latest env set CRON_SECRET=$(openssl rand -hex 32)
npx gigadrive@latest deploy
```

Open `/admin` on the deployment URL, sign in, and create your first link.

These commands set the variables for every environment of the application. To store them as
sensitive values that nobody can read back, set each one per environment instead, with
`--env <environment ID> --sensitive`. The CLI accepts sensitive values only on the Production and
Preview environments, and `--env` takes the environment's ID, not its name. The console does the
same without an ID: open the application's **Settings**, then **Variables**, pick the environment
and tick **Secret**.

To run it in Production on your own domain, put this directory in a repository of your own and
import it in the console (Import from Git): pushes to `main` then deploy to Production and other
branches to Preview. Production gets its own, empty database.

**Cron jobs run only for production deployments.** A copy deployed with `gigadrive deploy` lands in
Preview, so nothing is rolled up there. The dashboard still shows the right numbers, because it
counts raw clicks and rolled-up days together; the raw `clicks` table just keeps growing until the
app reaches Production. The scheduler reads `CRON_SECRET` when a deployment goes live, so deploy
again after you change it. A night that fails is not retried, and does not need to be: the next run
rolls up everything from before its own day.

## Environment variables

| Variable                        | What it is for                                                                                                                                                                 | Created after the first deploy |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| `ADMIN_PASSWORD`                | The password for `/admin`. It also keys the signature of the session cookie, so changing it signs everyone out.                                                                | No. You choose it, and set it once the first deploy has created the application. |
| `CRON_SECRET`                   | The nightly cron request carries `Authorization: Bearer <CRON_SECRET>`. `/api/cron/rollup` answers `401` to anything else, and `500` when the variable is not set.            | No. You choose it, as above.   |
| `GIGADRIVE_DATABASE_MAIN_URL`   | The address of the `main` database. Injected by the platform into every build and Function; you never set it there. Locally it is `file:local.db`.                             | No. Injected by the platform.  |
| `GIGADRIVE_DATABASE_MAIN_TOKEN` | The token for the `main` database. Injected by the platform. Locally a SQLite file needs none; set it only to reach a hosted database with a short-lived token.                | No. Injected by the platform.  |

## Run it locally

You need Node.js 22 or newer and pnpm.

```bash
pnpm install
cp .env.example .env.local   # then pick an ADMIN_PASSWORD
pnpm db:migrate              # creates local.db
pnpm db:seed                 # optional: six demo links with two weeks of clicks
pnpm dev
```

Open <http://localhost:3000/admin>. Locally the database is the SQLite file `local.db`, as
[Local development](https://docs.gigadrive.de/network/databases/local-development) describes.
`pnpm db:seed` replaces everything in it and refuses to run against anything but a `file:` URL.

To run the nightly roll-up by hand:

```bash
curl -H "Authorization: Bearer <your CRON_SECRET>" http://localhost:3000/api/cron/rollup
```

To change the schema, edit `src/db/schema.ts`, run `pnpm db:generate`, and commit the new file in
`drizzle/`. The next deployment applies it to its environment's database before `next build`. The
old deployment keeps serving until the new one is live, so add a column before code uses it, and
drop one only after the code has stopped reading it.

## How it works

```text
gigadrive.yaml                      the `main` database and the nightly cron job
drizzle.config.ts                   Drizzle Kit, reading the injected database variables
drizzle/                            generated SQL migrations, applied by `pnpm build`
src/db/schema.ts                    links, raw clicks, and per-day click counts
src/db/index.ts                     the Drizzle client, created once per Function
src/lib/links.ts                    validation, queries, and the roll-up
src/lib/session.ts                  password check and the signed session cookie
src/app/[slug]/route.ts             the redirect
src/app/admin/                      the admin page, its server actions and small client components
src/app/api/cron/rollup/route.ts    the nightly roll-up endpoint
scripts/seed.mts                    demo data for a local database
```

- **A click.** `GET /<slug>` looks the slug up and answers `302` and tells browsers not to cache it,
  so they come back through the app (and the counter) next time. The click is inserted into
  `clicks` after the response is sent. An unknown slug gets a `404` page; a path that cannot be a
  slug, such as `/favicon.ico`, gets it without a database query.
- **The dashboard.** `/admin` adds each link's rolled-up days from `daily_clicks` to its raw rows in
  `clicks`, and draws the last 14 UTC days as a small SVG bar chart on the server. Creating checks
  that the URL is `http` or `https` with a full host name, and that a custom slug is 1 to 64
  lowercase letters, digits or hyphens and not `admin` or `api`. Without a custom slug, a random
  six-character one is drawn. Deleting a link removes its counts too.
- **Signing in.** The password is compared in constant time. The session cookie holds an expiry
  time and an HMAC-SHA256 signature keyed by `ADMIN_PASSWORD`, is `HttpOnly` and `SameSite=Lax`,
  and lasts seven days. Every server action checks it again.
- **The roll-up.** In one transaction, `/api/cron/rollup` adds the raw clicks from before today
  (UTC) to `daily_clicks` and deletes them. Running it twice does nothing the second time.
