# Page archiver

Save a copy of the pages you list every night, and browse or download any day's copy, with a
summary of what changed since the copy before.

![A pricing page's archive: three months of daily copies on a calendar, changed days highlighted, and the list of copies with their changes and sizes](screenshot.png)

## What it shows off

- [Containers](https://docs.gigadrive.de/network/configuration/containers): a Python app (FastAPI
  and Uvicorn) built from its own `Dockerfile` and run as a Function. Any language works the same
  way.
- [Queue schedules](https://docs.gigadrive.de/network/queues/schedules): a schedule on the `archive`
  queue starts a run every night at 03:00 UTC. No scheduler or worker of your own.
- [Sending messages](https://docs.gigadrive.de/network/queues/sending-messages): a run fans out into
  one message per page, with an ordering group and a deduplication key, so each page is saved in a
  short request of its own and a page is never queued twice for the same day.
- [Push consumers](https://docs.gigadrive.de/network/queues/push-consumers): the platform posts each
  message to `/queues/archive` and retries it when it fails. There is no Python SDK, so the app
  checks the delivery signature itself, following the steps in the docs.
- [File Storage over the API](https://docs.gigadrive.de/network/file-storage/uploading-objects):
  every copy goes to the private `archive` bucket through upload sessions, and is read back through
  [signed access URLs](https://docs.gigadrive.de/network/file-storage/access-urls).
- No keys to manage: the Function's
  [own credential](https://docs.gigadrive.de/network/oidc-federation/scopes) covers the bucket and
  the queue. The only variable you set is the password.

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

The app stays locked until it has a password. Once the application exists, set it in the
[console](https://console.gigadrive.de) and deploy again:

1. Open the application's **Settings > Variables**, pick the Preview environment, and add
   `ADMIN_PASSWORD` with a long password, with **Secret** ticked. A secret variable belongs to one
   environment.
2. **Deploy again**, so the variable reaches the Function:

   ```bash
   npx gigadrive@latest deploy
   ```

Then open the app, sign in, and add the pages you want to keep. Tonight's run saves the first
copies, or select **Archive now**. Changing `ADMIN_PASSWORD` signs everyone out.

To run it in Production on your own domain, put this directory in a repository of your own and
import it in the console (Import from Git): pushes to `main` then deploy to Production and other
branches to Preview. Production gets its own bucket and queue, and needs `ADMIN_PASSWORD` set for
the Production environment the same way.

### Each environment archives on its own

A queue and a bucket belong to one environment, and each deployment applies the schedule in
`gigadrive.yaml` to its own environment's queue. So a Preview deployment's schedule fires too, and
if you deploy to both Preview and Production, each environment fetches your pages every night into
its own bucket.

## Environment variables

| Variable                         | What it is for                                                                                          | Created after the first deploy             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `ADMIN_PASSWORD`                 | Password for the whole app. Without it every page stays locked.                                         | Yes, set it per environment as shown above |
| `GIGADRIVE_CLIENT_ID`            | The Function's own credential for the bucket and the queue. Locally, the ID of an API key you create.   | Set by the platform                        |
| `GIGADRIVE_CLIENT_SECRET`        | The secret of that credential. Locally, the API key's secret.                                           | Set by the platform                        |
| `GIGADRIVE_APPLICATION_ID`       | The application whose bucket and queue the app uses. Locally, your application's ID.                    | Set by the platform                        |
| `GIGADRIVE_API_BASE_URL`         | The API host. Defaults to `https://api.gigadrive.network`.                                              | Set by the platform                        |
| `GIGADRIVE_QUEUE_SIGNING_SECRET` | Verifies that a message posted to `/queues/archive` came from the queue.                                | Set by the platform                        |
| `GIGADRIVE_DEPLOYMENT_ID`        | Without it the app knows it runs locally: **Archive now** runs in the request, and the cookie is not `Secure`. | Set by the platform                 |
| `STORAGE_ENVIRONMENT`            | Local development only: the environment whose bucket to use, such as `preview`. Leave it unset when deployed. | No, local only                      |

## Run it locally

There is no queue on your machine, so nothing runs on a schedule, and **Archive now** saves the
pages inside the request instead. The copies still go to a Gigadrive Network bucket, since File
Storage has no local emulator:

1. Deploy once, so the Preview environment's `archive` bucket exists.
2. In the console, create an API key for the application with the scopes
   `network:storage_objects:read` and `network:storage_objects:write`. A key lasts 90 days unless
   you choose another expiry of up to 365 days; create a new one and replace both values when it
   runs out.
3. Copy `.env.example` to `.env`, put the key's ID and secret in `GIGADRIVE_CLIENT_ID` and
   `GIGADRIVE_CLIENT_SECRET` and the application's ID in `GIGADRIVE_APPLICATION_ID`, and keep
   `STORAGE_ENVIRONMENT=preview`.

```bash
docker build -t page-archiver .
docker run --rm -p 8080:8080 --env-file .env page-archiver
```

Open <http://localhost:8080> and sign in with the password in `.env`. Copies you save locally land
in the same bucket as the Preview deployment's. Until the three settings are filled in, the app
shows which one is missing.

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
gigadrive.yaml        the Dockerfile Function, its route, the bucket, the queue and its schedule
requirements.txt      every Python package, pinned
app/main.py           routes: sign-in, the pages, a copy's views, the queue consumer
app/archiver.py       address checks, fetching, text extraction, the change summary, one page's copy
app/storage.py        the bucket over the API, and where each file lives in it
app/queue.py          signature check for deliveries, and the send that fans a run out
app/api.py            the token exchange for the Function's own credential, and the API calls
app/auth.py           the password, the session cookie, and the cross-site request check
app/templates/        the HTML pages (Jinja2)
```

Every night the `nightly` schedule sends `{ "kind": "run" }` into the `archive` queue, and the
platform posts it to `/queues/archive`. The consumer checks the signature, reads the list of pages,
and sends one message per page back into the same queue. **Archive now** sends the same messages
straight from the app. Each message's deduplication key is the page and the day, so a page is
queued once per night, and repeated clicks on **Archive now** within a minute queue it once. All
messages for a page share an ordering group, so two copies of one page are never saved at once.

Each page message is its own delivery, up to three at a time. It fetches the page, following up to
five redirects, and gives up when the whole fetch, lookups and redirects included, passes 10
seconds. It refuses private network addresses, anything that is not HTML, text, JSON or XML, and
anything over 5 MB. Each host name is looked up once, every address it returns must be public, and
the app connects to that checked address, so a name that answers differently the second time cannot
point the fetch at a private network. Storing the copy takes a few seconds more, well inside the 30
seconds a request may take and the queue's 25 second `visibilityTimeout`.

A page that cannot be fetched, such as one that answers 404 or times out, is recorded as **Failed**
for that day and the delivery succeeds, so it is not retried until the next run. The queue retries a
delivery only when the bucket cannot be read or written, or the delivery itself runs out of time;
after three attempts the message stays in the queue's dead letters, where the console shows its
error.

A saved copy is two files under `archive/<page>/<day>/` in the bucket: the page exactly as the
server sent it, and its readable text. The delivery compares that text with the page's copy from
the last earlier day and records the lines added and removed in `index/<page>.json`, which the
calendar and the lists read, and the changed lines in `changes.txt` next to the copy. A day holds one
copy per page: archiving again the same day replaces it, still compared with the day before, and a
failed fetch never replaces a copy saved earlier that day. The list of pages is `pages.json`. Copies stay until
you delete them from the bucket in the console.

The **Page** view shows a copy in a sandboxed frame. The app serves it with a content security
policy that blocks scripts and every request the page would make, so it runs no code and never
contacts the original site; it shows without images or outside stylesheets. **Text** shows the
extracted text, **Changes** the lines that differ from the copy before, and **Download** the file as
it was saved.

The whole app is behind one password. The session cookie lasts 30 days and is checked on the
server, and the app refuses form posts sent from other sites, including other apps on
`gigadrive.app`.
