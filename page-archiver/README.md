# Page archiver

Save a copy of the pages you list every night, and browse or download any day's copy, with a
summary of what changed since the day before.

![A pricing page's archive: three months of daily copies on a calendar, changed days highlighted, and the list of copies with their changes and sizes](screenshot.png)

## What it shows off

- [Containers](https://docs.gigadrive.de/network/configuration/containers): a Python app (FastAPI
  and Uvicorn) built from its own `Dockerfile` and run as a Function. Any language works the same
  way.
- [Max duration](https://docs.gigadrive.de/network/functions/max-duration): `gigadrive.yaml` raises
  the Function's limit from 30 seconds to 15 minutes, so one request can archive every page.
- [Queue schedules](https://docs.gigadrive.de/network/queues/schedules): a schedule on the `archive`
  queue starts a run every night at 03:00 UTC. No scheduler or worker of your own.
- [Push consumers](https://docs.gigadrive.de/network/queues/push-consumers): the platform posts each
  run to `/queues/archive`. There is no Python SDK, so the app checks the delivery signature itself,
  following the steps in the docs, and a run that fails is retried.
- [Sending messages](https://docs.gigadrive.de/network/queues/sending-messages): **Archive now**
  sends a run to the same queue through the REST API, with the Function's
  [own credential](https://docs.gigadrive.de/network/oidc-federation/oidc-provider) and a
  deduplication key, so repeated clicks within a minute queue one run.
- [File Storage over S3](https://docs.gigadrive.de/network/file-storage/s3-compatible-api): every
  copy goes to the `archive` bucket through `boto3`, with an
  [S3 credential](https://docs.gigadrive.de/network/file-storage/s3-credentials) for the
  environment.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/page-archiver
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. The first deployment builds the image and
creates the `archive` bucket and the `archive` queue with its nightly schedule.

The app needs three settings that only exist once the application does. Each belongs to one
environment, so use the Preview environment's ID, which the console shows on the application's
environments:

1. **An S3 credential.** In the console, open the Preview environment, then File Storage, then S3
   credentials, and select **Create credential**. Copy the secret now: it is shown once.
2. **The variables.** Set the key pair and a password for the archive:

   ```bash
   npx gigadrive@latest env set S3_ACCESS_KEY_ID=<access key ID> --env <preview environment ID>
   npx gigadrive@latest env set S3_SECRET_ACCESS_KEY=<secret access key> --sensitive --env <preview environment ID>
   npx gigadrive@latest env set ADMIN_PASSWORD=<a long password> --sensitive --env <preview environment ID>
   ```

   In the console, the same is application Settings, then Variables: pick the environment and tick
   **Secret** for the two sensitive values.
3. **Deploy again**, so the new variables reach the Function:

   ```bash
   npx gigadrive@latest deploy
   ```

Then open the app, sign in, and add the pages you want to keep. Tonight's run saves the first
copies, or select **Archive now**. Until the credential is set, the app shows which setting is
missing.

An S3 credential does not expire. To swap it, create a new one in the same environment, set both
variables to it, deploy, and then revoke the old one. Changing `ADMIN_PASSWORD` signs everyone out.

To run it in Production on your own domain, put this directory in a repository of your own and
import it in the console (Import from Git): pushes to `main` then deploy to Production and other
branches to Preview. Production gets its own bucket, so it needs its own S3 credential and its own
three variables, set with the Production environment's ID.

### Each environment archives on its own

A queue and a bucket belong to one environment, and each deployment applies the schedule in
`gigadrive.yaml` to its own environment's queue. So a Preview deployment's schedule fires too, and
if you deploy to both Preview and Production, each environment fetches your pages every night into
its own bucket.

## Environment variables

| Variable                         | What it is for                                                                                  | Created after the first deploy             |
| -------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `ADMIN_PASSWORD`                 | Password for the whole app. Without it every page stays locked.                                 | Yes, set it per environment as shown above |
| `S3_ACCESS_KEY_ID`               | Access key ID of the environment's S3 credential.                                               | Yes, set it per environment as shown above |
| `S3_SECRET_ACCESS_KEY`           | Secret of that credential. Set it as sensitive.                                                 | Yes, set it per environment as shown above |
| `GIGADRIVE_STORAGE_ARCHIVE_SLUG` | The `archive` bucket's slug, the name `boto3` sends. Set by the platform; locally in `.env`.    | Set by the platform                        |
| `GIGADRIVE_QUEUE_SIGNING_SECRET` | Verifies that a run posted to `/queues/archive` came from the queue.                            | Set by the platform                        |
| `GIGADRIVE_CLIENT_ID`            | With the secret below, the Function's own credential, exchanged for a token to send **Archive now** runs. | Set by the platform               |
| `GIGADRIVE_CLIENT_SECRET`        | The secret of that credential.                                                                  | Set by the platform                        |
| `GIGADRIVE_APPLICATION_ID`       | The application whose queue **Archive now** sends to.                                           | Set by the platform                        |
| `GIGADRIVE_API_BASE_URL`         | The API host for that send. Defaults to `https://api.gigadrive.network`.                        | Set by the platform                        |
| `GIGADRIVE_DEPLOYMENT_ID`        | Without it the app knows it runs locally: **Archive now** runs in the request, and the session cookie is not `Secure`. | Set by the platform |

## Run it locally

There is no queue on your machine, so nothing runs on a schedule, and **Archive now** runs inside
the request instead. The app still stores its copies in a Gigadrive Network bucket: use the Preview
environment's S3 credential, and copy the bucket's slug from the S3 credentials page.

```bash
cp .env.example .env   # then fill in the credential and the slug
docker build -t page-archiver .
docker run --rm -p 8080:8080 --env-file .env page-archiver
```

Open <http://localhost:8080> and sign in with the password in `.env`. Copies you save locally land
in the same bucket as the Preview deployment's.

Without Docker, use Python 3.14:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
set -a; . ./.env; set +a
.venv/bin/uvicorn app.main:app --port 8080 --reload
```

## How it works

```text
Dockerfile            python:3.14-slim, the pinned packages, and Uvicorn on port 8080
gigadrive.yaml        the Dockerfile Function (15 minute limit), its route, the bucket, the queue
requirements.txt      every Python package, pinned
app/main.py           routes: sign-in, the pages, a copy's views, the queue consumer
app/archiver.py       address checks, fetching, text extraction, the change summary, the run
app/storage.py        the bucket over boto3, and where each file lives in it
app/queue.py          signature check for deliveries, token exchange and send for Archive now
app/auth.py           the password, the session cookie, and the cross-site request check
app/templates/        the HTML pages (Jinja2)
```

Every night the `nightly` schedule sends `{ "kind": "run" }` into the `archive` queue, and the
platform posts it to `/queues/archive`. The consumer checks the signature, then fetches every page,
five at a time. Each fetch follows up to five redirects, gives up after 30 seconds, and refuses
private network addresses, anything that is not HTML, text, JSON or XML, and anything over 5 MB.

A saved copy is two files under `archive/<page>/<day>/` in the bucket: the page exactly as the
server sent it, and its readable text. The run compares that text with the page's previous copy and
records the lines added and removed in `archive/<page>/index.json`, which the calendar and the lists
read. A day holds one copy per page: archiving again the same day replaces it, and a failed fetch
never replaces a copy saved earlier that day. The list of pages is `pages.json`, and the last run's
results are `runs/latest.json`. Copies stay until you delete them from the bucket in the console.

The **Page** view shows a copy in a sandboxed frame. The app serves it with a content security
policy that blocks scripts and every request the page would make, so it runs no code and never
contacts the original site; it shows without images or outside stylesheets. **Text** shows the
extracted text, **Changes** the lines that differ from the copy before, and **Download** the file as
it was saved.

The queue runs one delivery at a time (`concurrency: 1`). A run of 50 pages takes at most about five
minutes, the queue's 10 minute `visibilityTimeout` sits above that, and the Function's 15 minute
`max_duration` above both. If a run still nears the delivery's deadline, it skips the pages it has
not started, and the next run saves them. A run that fails three times, such as one with a revoked
S3 credential, stays in the queue's dead letters, where the console shows its error.

The whole app is behind one password. The session cookie lasts 30 days and is checked on the
server, and the app refuses form posts sent from other sites, including other apps on
`gigadrive.app`.
