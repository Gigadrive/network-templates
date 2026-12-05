# Uptime monitor

Check your URLs every five minutes, keep the history in SQLite, and publish a status page with
90 days of uptime and the incidents behind it.

![A status page: five services with their latency, 90 daily uptime bars each, and two past incidents](screenshot.png)

## What it shows off

- [Queue schedules](https://docs.gigadrive.de/network/queues/schedules): `gigadrive.yaml` declares
  two schedules on the `checks` queue, a five-field cron that starts a check run every five minutes
  and a nightly cleanup at 03:30 in `Europe/Berlin`. No scheduler or worker of your own.
- [Push consumers](https://docs.gigadrive.de/network/queues/push-consumers): the platform posts each
  message to `/queues/checks`, where the SDK's `handler` verifies the delivery signature before the
  run starts. A run that throws is retried with backoff, and the queue runs one delivery at a time.
- [Sending messages](https://docs.gigadrive.de/network/queues/sending-messages): **Check now** on the
  admin page sends one more run to the same queue, with a deduplication key so repeated clicks within
  the same minute queue one run.
- [Databases](https://docs.gigadrive.de/network/databases/libsql-client): monitors, checks, daily
  uptime and incidents live in a SQLite database through `@libsql/client`. The build creates the
  tables.
- [SvelteKit](https://docs.gigadrive.de/network/frameworks/sveltekit) on the Node adapter, with no
  API keys: the Function's [own credential](https://docs.gigadrive.de/network/oidc-federation/scopes)
  covers sending to the queue.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/uptime-monitor
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. The first deployment creates the `main`
database and the `checks` queue with its two schedules, and the build creates the tables. The
status page is public and starts empty.

The admin page, where you add the URLs to check, stays locked until the app has a password. Set
`ADMIN_PASSWORD` once the application exists, then deploy again. A sensitive variable belongs to one
environment: in the [console](https://console.gigadrive.de), open the application's **Settings**,
then **Variables**, add `ADMIN_PASSWORD` to the **Preview** environment with **Secret** ticked, and
deploy again:

```bash
npx gigadrive@latest deploy
```

From the CLI, the same is
`npx gigadrive@latest env set ADMIN_PASSWORD=<a long password> --sensitive --env <environment ID>`,
where `--env` takes the environment's ID, not its name.

Then open `/admin`, sign in, and add a monitor: a name, the URL, and the status code you expect.
The next scheduled run checks it, or select **Check now**.

To run it in Production on your own domain, put this directory in a repository of your own and
import it in the console (Import from Git): pushes to `main` then deploy to Production and other
branches to Preview. Production needs `ADMIN_PASSWORD` set on the Production environment too.

### Schedules run in the environment that deployed them

A queue belongs to one environment, and each deployment applies the schedules in `gigadrive.yaml`
to its own environment's queue. The schedules docs set no Production-only rule for queues, unlike
[cron jobs](https://docs.gigadrive.de/network/functions/cron-jobs), which run only for Production
deployments. So a Preview deployment's schedules fire too, and their messages go to the deployment
currently serving Preview. If you deploy to both Preview and Production, each environment checks
your URLs on its own, with its own database and its own status page, and the checks run twice.
Each environment can hold 10 schedules on the Starter plan; this app uses two.

### Stop the checks

The `every-5-minutes` schedule sends 288 messages a day, each one a check of every monitor, for as
long as the environment exists. To stop it, open the environment's **Queues** in the console,
choose `checks`, and switch the schedule off on its **Schedules** tab. A deployment leaves a
schedule's switch as it is unless `gigadrive.yaml` sets it, so it stays off. To turn it off from the
file instead, uncomment `enabled: false` under the schedule and deploy. Deleting the `checks` queue
from **More actions** stops it too, until the next deployment creates the queue again.

## Environment variables

| Variable                        | What it is for                                                                                         | Created after the first deploy             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `ADMIN_PASSWORD`                | Password for `/admin`, where monitors are added and removed. Without it, `/admin` stays locked. A sign-in lasts 30 days, and changing the password signs everyone out. | Yes, set it per environment as shown above |
| `STATUS_PAGE_TITLE`             | Heading of the public status page. Optional, defaults to `Service status`.                             | No, optional                               |
| `GIGADRIVE_DATABASE_MAIN_URL`   | The `main` database. Injected by the platform; locally `file:local.db`.                                | Set by the platform                        |
| `GIGADRIVE_DATABASE_MAIN_TOKEN` | The token for that database. Injected by the platform; not needed for a local file.                    | Set by the platform                        |
| `GIGADRIVE_DEPLOYMENT_ID`       | Injected by the platform. Without it the app knows it runs locally and **Check now** skips the queue.  | Set by the platform                        |

The SDK also reads `GIGADRIVE_QUEUE_SIGNING_SECRET`, `GIGADRIVE_CLIENT_ID`,
`GIGADRIVE_CLIENT_SECRET` and `GIGADRIVE_APPLICATION_ID`, which the platform injects into every
deployed Function. The app's own code never reads them, and you never set them.

## Run it locally

```bash
pnpm install
cp .env.example .env
pnpm dev
```

`pnpm dev` creates the tables in `local.db` and starts the app on <http://localhost:5173>. Sign in
to `/admin` with the password in `.env` (`change-me` until you change it).

There is no queue on your machine, so nothing runs on a schedule. **Check now** runs the checks
inside the request instead, and the queue consumer refuses every request, since it accepts only
signed deliveries. To look at a status page with history, fill an empty `local.db` with sample
data:

```bash
pnpm seed
```

`pnpm seed` creates the tables if they are missing, then adds five monitors with 90 days of daily
uptime and two past incidents. Their URLs are placeholders under `example.com`, so a check run marks
most of them down. To start over, delete `local.db` and restart `pnpm dev`.

### Sign-in

The admin session is a cookie signed with `ADMIN_PASSWORD` and stamped with the time it was issued,
so nothing is stored on the server. The server refuses a session older than 30 days, and changing
the password signs everyone out. Over HTTPS the cookie is named `__Host-uptime_admin`, which no
other app on `*.gigadrive.app` can set. Every request that changes something must come from the
app's own pages: SvelteKit checks the origin of form posts, and the app also refuses any such
request whose `Sec-Fetch-Site` header names another site. A wrong password is answered after half
a second.

## How it works

```text
gigadrive.yaml                    the database, the checks queue and its two schedules
scripts/migrate.js                creates the tables; runs before every build and before pnpm dev
scripts/seed.js                   sample monitors and history for a local database
src/lib/server/checks.ts          runs the checks, records results, opens and resolves incidents, prunes
src/lib/server/url-guard.ts       refuses URLs that point at private or local addresses
src/lib/server/queue.ts           the typed handle on the checks queue
src/lib/server/status.ts          reads everything the status page shows in one round trip
src/routes/queues/checks/+server.ts   the push consumer: verifies the signature, runs or prunes
src/routes/+page.svelte           the public status page
src/routes/admin/                 sign in, add and remove monitors, Check now, recent checks
src/hooks.server.ts               refuses cross-site requests that change state
```

Every five minutes the `every-5-minutes` schedule sends `{ "kind": "run" }` into the `checks` queue,
and the platform posts it to `/queues/checks`. The consumer requests every monitored URL in
parallel with a GET, follows up to 5 redirects, and waits up to 10 seconds in all. A check passes
when the final status equals the monitor's expected status. A monitor that expects a redirect status,
such as `301`, gets the first response instead of following it.

A check runs inside your deployment, so it only requests public addresses: plain `http://` or
`https://`, on port 80, 443, 8080 or 8443, to a host whose every DNS address is public. Loopback,
link-local, private-network and other reserved addresses are refused when you add the monitor and
again before each request and each redirect, and the check reports why.

Each result is written once per run: the queue message ID is the run's ID, and a result and
everything derived from it are written in one transaction, so a delivery that repeats records
nothing new and a write that fails leaves nothing behind for the retry to skip. A result goes into
three places:

- `checks`, every single result, kept for 7 days and shown on the admin page.
- `daily_stats`, one row per monitor and UTC day with the number of checks, passes and the
  latency total, kept for 90 days. The uptime bars and percentages come from here.
- `incidents`: two failed checks in a row open an incident that starts at the first failure, and
  the next passing check resolves it. A single failure, or a response slower than 2 seconds, shows
  the monitor as degraded.

The `nightly-prune` schedule sends `{ "kind": "prune" }` at 03:30 Berlin time, which deletes raw
checks older than 7 days and daily rows and resolved incidents older than 90 days, so the database
stays small however long the monitor runs.

The queue's `concurrency: 1` delivers one run at a time, so a manual run and a scheduled one
normally do not overlap. A run must answer within the queue's `visibilityTimeout` of 25 seconds
minus one, while the Function may keep running up to its 30-second limit, so a run that overruns can
still be finishing when its retry starts. The transaction per result keeps that case correct. A run
that fails three times becomes a dead letter, where the console shows its error, and is kept for the
queue's retention period, 4 days by default. The admin page accepts up to 50 monitors, which keeps a
run well inside that time.
