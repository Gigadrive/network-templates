# Laravel files

Upload, list and share files from a Laravel app, with a nightly clean-up that deletes each file
once its retention ends.

![The Files page: eight shared files with their size, upload time and when each one is deleted](screenshot.png)

## What it shows off

- [Laravel](https://docs.gigadrive.de/network/frameworks/laravel) on its own preset: no front-end
  build, Blade views, cookie sessions and no database.
- The Function's [own credential](https://docs.gigadrive.de/network/oidc-federation/scopes): the
  app exchanges `GIGADRIVE_CLIENT_ID` and `GIGADRIVE_CLIENT_SECRET`, which the platform sets, for a
  token, and calls File Storage's REST API with Laravel's HTTP client. No key to create.
- [Buckets](https://docs.gigadrive.de/network/file-storage/buckets): `gigadrive.yaml` declares the
  `files` bucket. The bucket listing is the file list; each file's key records when it expires.
- [Uploading objects](https://docs.gigadrive.de/network/file-storage/uploading-objects): the app
  opens an upload session for the file's exact size and SHA-256, and the browser sends the bytes
  to the session's tus URL in 8 MiB chunks, picking up from File Storage's offset after a dropped
  connection. Files can be far larger than the Function's 6 MB request limit, and File Storage
  refuses any byte past the size the session declared.
- [Access URLs](https://docs.gigadrive.de/network/file-storage/access-urls): a share link points at
  the app, which mints a signed URL that lasts five minutes on each click.
- [Queue schedules](https://docs.gigadrive.de/network/queues/schedules) and
  [push consumers](https://docs.gigadrive.de/network/queues/push-consumers): every night at 03:00
  Berlin time a schedule sends a message to the `cleanup` queue, and the platform posts it to
  `/queues/cleanup`. The route is exempt from Laravel's CSRF check and verifies the delivery's
  signature instead.
- [Trash and restore](https://docs.gigadrive.de/network/file-storage/trash): a deleted file stays
  restorable in the bucket's trash for 30 days.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/laravel-files
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. The build runs `composer install`. The first
deployment creates the `files` bucket and the `cleanup` queue with its nightly schedule.

The file list stays locked until the app has a password. Set `FILES_PASSWORD` once the
application exists, then deploy again:

1. In the [console](https://console.gigadrive.de), open the application's **Settings > Variables**.
2. Add `FILES_PASSWORD` with a long password, for the Preview environment, with **Secret** ticked.
   A secret variable belongs to one environment.
3. Deploy again with `npx gigadrive@latest deploy`.

With the CLI instead, pass the environment's ID, which the console shows on the application's
environments:

```bash
npx gigadrive@latest env set FILES_PASSWORD=<a long password> --sensitive --env <environment ID>
npx gigadrive@latest deploy
```

That is the only variable you must set. File Storage needs no key: every deployed Function gets a
credential that may list, upload, sign and delete the objects in its own environment's buckets.

A sign-in lasts seven days. Changing `FILES_PASSWORD` signs everyone out.

Laravel's `APP_KEY` needs no setting: the platform generates one for each environment and keeps it
across deployments. It signs the share links and encrypts the session cookie, so if you store your
own `APP_KEY`, every share link handed out before stops working.

Share links start with the address you opened the page on. On a Preview deployment that is the
deployment's own hostname, so its links last only as long as that deployment. For links that
outlive deployments, set `SHARE_BASE_URL` to a stable address of the same environment, such as your
production domain, the same way as `FILES_PASSWORD`. Every link stays valid on any address of its
environment, since its signature leaves out the host.

To run it in Production on your own domain, put this directory in a repository of your own and
import it in the console (Import from Git): pushes to `main` then deploy to Production and other
branches to Preview. Production gets its own bucket and queue, and needs `FILES_PASSWORD` set for
the Production environment the same way.

### The clean-up runs in every environment that deployed it

Each deployment applies the schedule in `gigadrive.yaml` to its own environment's queue, so the
nightly clean-up runs in Preview as well as in Production, each on its own bucket. To run it now,
open the `cleanup` queue in the console, then the **Schedules** tab, and select **Run now**. Each
environment can hold 10 schedules on the Starter plan; this app uses one.

## Environment variables

| Variable                         | What it is for                                                                                                                                 | Created after the first deploy                          |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `FILES_PASSWORD`                 | The password for uploading, listing and deleting files. Without it nobody can sign in.                                                         | Yes, a secret per environment, as shown above           |
| `SHARE_BASE_URL`                 | Optional. The stable address share links start with, such as `https://files.example.com`. Unset, links use the address the page was opened on. | Optional, per environment                               |
| `APP_KEY`                        | Laravel's encryption key: signs share links and encrypts the session cookie. Generated by the platform per environment.                        | Set by the platform; locally `php artisan key:generate` |
| `GIGADRIVE_CLIENT_ID`            | The Function's own credential, which the app exchanges for a File Storage token. Locally, an API key's ID.                                     | Set by the platform                                     |
| `GIGADRIVE_CLIENT_SECRET`        | The secret of that credential. Locally, the API key's secret.                                                                                  | Set by the platform                                     |
| `GIGADRIVE_APPLICATION_ID`       | The application whose `files` bucket the app addresses.                                                                                        | Set by the platform                                     |
| `GIGADRIVE_API_BASE_URL`         | The API host. Defaults to `https://api.gigadrive.network`.                                                                                     | Set by the platform                                     |
| `GIGADRIVE_QUEUE_SIGNING_SECRET` | The secret the clean-up route checks each queue delivery's signature with. Not needed locally.                                                 | Set by the platform                                     |
| `STORAGE_ENVIRONMENT`            | Local runs only: the environment whose bucket an API key uses, such as `preview`. A Function's credential knows its own.                       | No, local only                                          |

## Run it locally

With PHP 8.4 and Composer installed:

```bash
composer install
cp .env.example .env
php artisan key:generate
php artisan serve
```

Open <http://localhost:8000> and sign in with the `FILES_PASSWORD` from `.env` (`change-me` until
you change it). The page asks for File Storage until you connect a bucket, since File Storage has no
local emulator:

1. Deploy once, so the Preview environment's `files` bucket exists.
2. In the console, create an API key for the application with the scopes
   `network:storage_objects:read`, `network:storage_objects:write` and
   `network:storage_objects:delete`. A key lasts 90 days unless you choose another expiry of up to
   365 days; create a new one and replace both values when it runs out.
3. Put its ID and secret in `GIGADRIVE_CLIENT_ID` and `GIGADRIVE_CLIENT_SECRET` in `.env`, and the
   application's ID in `GIGADRIVE_APPLICATION_ID`. Keep `STORAGE_ENVIRONMENT=preview`.

Files you upload locally land in the Preview bucket.

Without PHP, run the same commands in the official Composer image, which includes PHP:

```bash
docker run --rm -v "$PWD":/app -w /app composer:2 composer install
cp .env.example .env
docker run --rm -v "$PWD":/app -w /app composer:2 php artisan key:generate
docker run --rm -it -p 8000:8000 -v "$PWD":/app -w /app composer:2 php artisan serve --host=0.0.0.0 --port=8000
```

`php artisan serve` passes only the variables in `.env` to the app, so set them there rather than
in your shell. Nothing runs the clean-up on your machine, and `/queues/cleanup` refuses every
request, since it accepts only signed deliveries.

## How it works

```text
gigadrive.yaml                        the files bucket, the cleanup queue and its nightly schedule
config/files.php                      the password, the API credential, retention, the size limit, the link address
app/Files/StoredFile.php              builds and parses the keys that carry each file's expiry
app/Files/FileStore.php               the token, listing, upload sessions, signed URLs, deletes, clean-up
app/Files/QueueSignature.php          verifies the queue's delivery signature
app/Http/Controllers/FileController.php      the file list, upload sessions, share links and deletes
app/Http/Controllers/CleanupController.php   the push consumer that deletes expired files
app/Http/Middleware/RequirePassword.php      keeps everything but share links behind the password
app/Http/Middleware/PreventRequestForgery.php  Laravel's CSRF check, without the XSRF-TOKEN cookie
routes/web.php                        the routes
resources/views/                      the Blade views
public/app.js                         hashing, the chunked tus upload with resume and progress, Copy link
```

**Talking to File Storage.** `FileStore` posts `GIGADRIVE_CLIENT_ID` and `GIGADRIVE_CLIENT_SECRET`
to `/oauth2/token` (the client credentials grant) and keeps the five-minute token in the file cache
of that copy of the Function. Every other call goes to
`/applications/<GIGADRIVE_APPLICATION_ID>/storage/buckets/files/...` with that token, and a `401`
gets one retry with a fresh token.

**Uploading.** The page reads the file once to compute its SHA-256, then sends the name, size,
digest and the retention you picked to `/uploads`. The app checks the size against the 200 MB limit
in `config/files.php`, chooses a key, and opens an upload session that declares that exact size and
digest. The browser sends the bytes to the session's URL with tus `PATCH` requests of 8 MiB each and
reloads the list. When a chunk fails, it waits, asks the URL for the offset File Storage holds (a
tus `HEAD`) and carries on from there, up to five times in a row. File Storage answers `413` to any
byte past the declared size and fails the upload if the digest does not match, so the limit holds
even for a signed-in person who skips the page. A session lasts 15 minutes, so a 200 MB file needs
an upload speed of about 2 Mbit/s. Before you raise the limit, check your uploaders' connections,
and keep in mind that the browser holds the whole file in memory while it computes the digest.

**The key is the record.** A file uploaded on 5 December with seven days of retention is stored as
`20261212T1830Z/k7qm4ztb2xv1/contract-draft-v3.docx`: the time its retention ends in UTC, a random
ID, and the file name reduced to letters, digits, dots, hyphens and underscores. The list is a paged
walk of the bucket's objects, 500 per request, which already carries every file's size and upload
time. The API groups keys at `/` by default, so the app passes a delimiter that never occurs in its
keys and gets them all in one flat listing. Objects with other keys are not listed and never
deleted.

**Sharing.** Each file's link is a Laravel signed route, `/f/<key>`, that expires when the file's
retention ends, so anyone with the link can download the file until then without signing in. The
signature covers the path and the expiry but not the host, which is why `SHARE_BASE_URL` can point
links at another address of the same environment. Each click looks the object up and redirects to a
signed File Storage URL that lasts five minutes. Files a browser can show, such as PDFs, images and
text, open in the browser tab; other types download. A file whose time is up loses its link in the
list. Downloads from signed URLs count against your storage transfer allowance.

**Cleaning up.** At 03:00 Berlin time the `nightly` schedule sends `{ "kind": "cleanup" }` to the
`cleanup` queue, and the platform posts it to `/queues/cleanup` with an `x-gigadrive-queue-signature`
header. The route recomputes the HMAC from the raw body and the delivery headers with
`GIGADRIVE_QUEUE_SIGNING_SECRET` and answers `401` if it does not match or is more than five minutes
old. The listing comes back in key order, and every key starts with its expiry, so the expired files
come first: the run deletes them ten at a time in parallel and stops at the first file still within
its retention. A run starts no batch after 15 seconds, and every request it sends to File Storage
gives up at 22 seconds, so it answers before the queue's 25-second visibility timeout and the
Function's 30 seconds. If expired files remain, it answers with
`x-gigadrive-queue-retry-after: 1`, and the queue delivers the same message again a second later
without spending an attempt. A run that throws answers `500`, and the queue retries it with backoff,
up to five attempts. Deleted files move to the bucket's trash, where they count toward stored bytes
until they are purged after 30 days.

**Signing in.** `FILES_PASSWORD` is compared in constant time, and a wrong password is answered
after half a second. Each running copy of the Function allows five tries a minute per address on its
own, so the limit slows guessing rather than stopping it at five. The app keeps no database, so
Laravel's cookie session driver stores the session in two cookies, both `Secure`, `HttpOnly`,
`SameSite=Lax` and limited to this host: `__Host-files_session` holds the session ID, and a second
cookie named after that ID holds the session data, encrypted with `APP_KEY`. The second one cannot
carry the `__Host-` prefix, since Laravel names it after the ID. The page sends Laravel's CSRF
token from a meta tag, so the app sets no `XSRF-TOKEN` cookie. The session records when it signed
in and a hash of the password it used, so it stops working after seven days or as soon as the
password changes. Signing out clears the cookies in your browser, but with nowhere to keep a list of
ended sessions, a copy of them taken before keeps working until one of those two happens.
