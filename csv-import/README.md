# CSV import

Upload a large contacts CSV, have it checked and cleaned in the background, and download the clean
file and an error report when the job is done.

![A finished import: row counts, download buttons, the problems found and the column mapping](screenshot.png)

## What it shows off

- [Max duration](https://docs.gigadrive.de/network/functions/max-duration): the NestJS app runs as
  one Function with `max_duration: 28800`, the 8-hour ceiling, so a job is not cut off after the
  default 30 seconds.
- [Push consumers](https://docs.gigadrive.de/network/queues/push-consumers): queueing a job sends a
  message to the `csv-jobs` queue, which Gigadrive Network delivers as a signed `POST` to
  `/api/queues/csv-jobs`. One delivery runs one whole job. The queue's visibility timeout of 7.5
  hours sits above the longest the app lets a job run and below the Function's `max_duration`, as
  the docs ask. A crash is retried, a file that cannot be imported goes to the dead-letter list.
- [Client-side uploads](https://docs.gigadrive.de/network/file-storage/client-side-uploads): the
  browser hashes the file and sends it straight to a private bucket in resumable chunks. The file
  never passes through the Function.
- [Access URLs](https://docs.gigadrive.de/network/file-storage/access-urls): the job reads its
  input through a signed URL, and each download link is the app's own URL, which mints a signed URL
  that lasts one minute and redirects to it.
- [Databases](https://docs.gigadrive.de/network/databases/libsql-client): a SQLite database holds
  each job's status and progress, which the jobs page polls while a job runs. The build creates the
  table.
- No API keys: the Function's
  [own credential](https://docs.gigadrive.de/network/oidc-federation/scopes) covers the queue, the
  upload sessions, the signed URLs and the uploads of the results.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/csv-import
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. The first deployment creates the `imports`
bucket, the `main` database and the `csv-jobs` queue that `gigadrive.yaml` declares, and the build
creates the table.

The app stays locked until it has a password, so a fresh deployment is never an open upload form.
Once the application exists, set `ADMIN_PASSWORD` in the console: open the application's
**Settings > Variables**, pick the Preview environment, and tick **Secret**. Then deploy again:

```bash
npx gigadrive@latest deploy
```

Open the deployment URL, sign in, and upload a CSV.
[`samples/contacts.csv`](samples/contacts.csv) is a made-up file with 200 rows and a few problems
to try it with.

To run it in Production on your own domain, put this directory in a repository of your own and
import it in the console (Import from Git): pushes to `main` then deploy to Production and other
branches to Preview. Production gets its own bucket, database and queue, and needs `ADMIN_PASSWORD`
set for the Production environment.

## Environment variables

| Variable                        | What it is for                                                                                                     | Created after the first deploy             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `ADMIN_PASSWORD`                | Password for the whole app. Without it, nobody can sign in. Changing it signs everyone out.                        | Yes, set it per environment in the console |
| `MAX_UPLOAD_MB`                 | Largest CSV a person can upload, in megabytes. Optional, defaults to `500`. See the memory note below.             | No, optional                               |
| `GIGADRIVE_DATABASE_MAIN_URL`   | The `main` database. Injected by the platform; locally `file:local.db`.                                            | Set by the platform                        |
| `GIGADRIVE_DATABASE_MAIN_TOKEN` | The token for that database. Injected by the platform; not needed for a local file.                                | Set by the platform                        |
| `GIGADRIVE_QUEUE_SIGNING_SECRET` | Verifies queue deliveries. Injected by the platform. Without it, as on your machine, jobs run in the app's own process. | Set by the platform                 |
| `GIGADRIVE_CLIENT_ID`           | The Function's own credential for the queue and File Storage. Locally, the ID of an API key you create.            | Set by the platform                        |
| `GIGADRIVE_CLIENT_SECRET`       | The secret of that credential. Locally, the API key's secret.                                                      | Set by the platform                        |
| `GIGADRIVE_APPLICATION_ID`      | The application whose bucket the app uses. Locally, your application's ID.                                         | Set by the platform                        |
| `STORAGE_ENVIRONMENT`           | Local development only: the environment whose bucket to use, such as `preview`. Leave it unset when deployed.      | No, local only                             |
| `PORT`                          | The port `pnpm start` listens on, `3000` by default. Ignored on Gigadrive Network.                                 | No, local only                             |

**Memory.** The Function has 2048 MB. A job keeps every distinct email it has seen, to find
duplicates, so its memory grows with the number of distinct emails in the file. It writes the clean
file and the error report to the temporary directory (`/tmp`) and uploads them when it is done.
Raise `memory` in `gigadrive.yaml` (up to 3009) before you raise `MAX_UPLOAD_MB` much further. The queue runs one job at a time (`concurrency: 1`) for the same
reason; raise both together.

## Run it locally

You need Node.js 22 or newer and pnpm.

```bash
pnpm install
cp .env.example .env   # then pick an ADMIN_PASSWORD
pnpm build             # compiles, bundles the browser script, creates the table in local.db
pnpm start
```

Open <http://localhost:3000>. Signing in and the jobs page work against the local database right
away. On your machine no queue delivery can reach the app, so a job runs in the app's own process
instead, with no retries.

Uploads and downloads need the real bucket, since File Storage has no local emulator:

1. Deploy once, so the Preview environment's `imports` bucket exists.
2. In the console, create an API key for the application with the scopes
   `network:storage_objects:read`, `network:storage_objects:write` and
   `network:storage_objects:delete`. A key lasts 90 days unless you choose another expiry of up to
   365 days; create a new one and replace both values when it runs out.
3. Put its ID and secret in `GIGADRIVE_CLIENT_ID` and `GIGADRIVE_CLIENT_SECRET`, and the
   application's ID in `GIGADRIVE_APPLICATION_ID`. Keep `STORAGE_ENVIRONMENT=preview`.

Files you upload locally land in the Preview bucket, while their job rows stay in `local.db`.

To try the cleaning rules alone, with no database, bucket or server, run them on a file:

```bash
pnpm build
pnpm clean-file samples/contacts.csv   # writes samples/contacts.cleaned.csv and .errors.csv
```

## How it works

```text
gigadrive.yaml                 the bucket, database and queue, and the Function's 8-hour limit
src/csv/rules.ts               the columns, their header spellings and one check per column
src/csv/clean.ts               the streaming cleaner: parse, check, deduplicate, write two files
src/jobs/jobs.controller.ts    opens the upload session, confirms the upload and queues the job
src/jobs/queue.controller.ts   the push consumer: verifies the delivery and runs the job
src/jobs/processor.service.ts  one job: read the input, clean it into /tmp, upload the results
src/not-found.filter.ts        the HTML page for a missing job or file
src/jobs/jobs.store.ts         the SQL for the jobs table, including progress and attempts
src/pages.controller.ts        sign-in, the jobs pages, downloads and deleting a job
src/views/                     the HTML, rendered on the server
client/main.ts                 the browser side: hash, upload with tus, follow running jobs
src/cli.ts                     `pnpm clean-file`: the same cleaning on a local file
```

A job goes like this:

1. The browser computes the file's SHA-256 in 16 MB slices and posts its name, size and digest to
   `/api/jobs`. The server checks the size, picks the key `jobs/<id>/<file name>`, stores the job,
   and opens an upload session for exactly that key, size and digest.
2. The browser sends the bytes to the session's signed URL with `tus-js-client`, in 16 MB chunks
   with a progress bar. The upload has to finish within 15 minutes of the session opening; a job
   whose upload did not finish by then shows as expired and can be deleted.
3. The browser calls `/api/jobs/<id>/start`. The server reads the session back, confirms it
   completed, marks the job queued and sends `{ jobId }` to the `csv-jobs` queue, with the job ID as
   the deduplication key so a double click queues it once.
4. The queue delivers the message to `/api/queues/csv-jobs`. The SDK's `handler` checks the
   signature; the job then streams the input from the bucket, through a signed URL that lasts until
   the delivery's deadline, and feeds it row by row through
   `csv-parse`. Every couple of seconds it writes its progress to the database, which the jobs page
   polls.
5. When the input is read, the job uploads the clean file and the error report next to it and
   marks the job done. Returning from the handler acknowledges the message.

The cleaning, in `src/csv/rules.ts`: the separator (comma, semicolon, tab or pipe) is taken from the
header row, and headers are matched loosely, so `E-mail` becomes `email` and `Surname` becomes
`last_name`. Only an email column is required. Emails are trimmed, lowercased and validated, names
and companies have their whitespace collapsed, phone numbers lose their separators and must have 7
to 15 digits, and countries must be two-letter codes. A row whose email appeared earlier in the file
is a duplicate. Other columns are kept, trimmed. Each rejected row goes to the error report with its
line number, its problems and its original values, so it can be fixed and imported again. In both
files, a value that a spreadsheet would run as a formula (one starting with `=`, `+`, `-`, `@`, a
tab or a carriage return) gets a leading `'`; valid phone numbers such as `+4930...` stay as they are.

Each delivery claims the job with a new attempt number, and every progress write checks that the
job still belongs to that attempt. Deleting a running job therefore stops it within a few seconds,
and a repeated delivery of a finished job does nothing. A run stops itself ten minutes before the
queue's deadline, marks the job failed and dead-letters the message, rather than being retried
from the start. Failed jobs stay on the page with their error; a failure the queue retries shows
until the next attempt starts.

Reading the input through a signed URL counts as File Storage data transfer. Deleting a job moves
its three files to the bucket's
[trash](https://docs.gigadrive.de/network/file-storage/trash), where File Storage deletes them for
good after 30 days.

Sign-in: the password is compared in constant time and a wrong one is answered after half a
second. The session cookie (`__Host-csv_import_session` over HTTPS) holds its issue time and an
HMAC-SHA256 keyed by `ADMIN_PASSWORD`, and the server refuses sessions older than 30 days. Because
every app on `*.gigadrive.app` counts as the same site, the app also refuses any request that
changes something unless its `Sec-Fetch-Site` and `Origin` headers say it came from the app's own
pages, and the JSON API reads only `application/json` bodies.
