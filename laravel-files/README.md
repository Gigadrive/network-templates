# Laravel files

Upload, list and share files from a Laravel app, with a nightly clean-up that deletes each file
once its retention ends.

![The Files page: eight shared files with their size, upload time and when each one is deleted](screenshot.png)

## What it shows off

- [Laravel](https://docs.gigadrive.de/network/frameworks/laravel) on its own preset: no front-end build,
  Blade views, cookie sessions and no database.
- [S3-compatible API](https://docs.gigadrive.de/network/file-storage/s3-compatible-api): Laravel's
  `s3` driver, as a `files` disk pointed at `https://s3.gigadrive.network`. The bucket listing is
  the file list; each file's key records when it expires.
- [Buckets](https://docs.gigadrive.de/network/file-storage/buckets): `gigadrive.yaml` declares the
  `files` bucket, and the app reads its slug from `GIGADRIVE_STORAGE_FILES_SLUG`, which the
  platform sets.
- Browser uploads with presigned URLs: the app signs a `PUT` URL and the browser sends the bytes to
  the bucket, so a file can be larger than the Function's 6 MB request limit.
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

The app needs three values before it can be used: a password, and an
[S3 credential](https://docs.gigadrive.de/network/file-storage/s3-credentials) for the bucket. A
credential belongs to one environment and can only be created once the environment has deployed,
and these are sensitive values, which are also stored per environment.

1. In the [console](https://console.gigadrive.de), open the application's Preview environment,
   then **File Storage**, then **S3 credentials**, and select **Create credential**. Copy the access
   key ID and the secret access key. The secret is shown once.
2. Open the application's **Settings > Variables**, pick the Preview environment, and add each of
   these with **Secret** ticked:
   - `FILES_PASSWORD`: a long password for signing in.
   - `AWS_ACCESS_KEY_ID`: the access key ID, which starts with `GA`.
   - `AWS_SECRET_ACCESS_KEY`: the secret access key.
3. Deploy again with `npx gigadrive@latest deploy`.

Until the credential is set, the app signs you in and shows which variables are missing.

A sign-in lasts seven days. Changing `FILES_PASSWORD` signs everyone out.

An S3 credential does not expire. To swap it, create a second credential, set the two variables to
it, deploy, then revoke the first one. Revoking a credential also stops any download URL it signed.

Laravel's `APP_KEY` needs no setting: the platform generates one for each environment and keeps it
across deployments. It signs the share links and encrypts the session cookie, so if you store your
own `APP_KEY`, every share link handed out before stops working.

To run it in Production on your own domain, put this directory in a repository of your own and
import it in the console (Import from Git): pushes to `main` then deploy to Production and other
branches to Preview. Production gets its own bucket and queue, and needs its own S3 credential and
the three variables set for the Production environment the same way.

### The clean-up runs in every environment that deployed it

Each deployment applies the schedule in `gigadrive.yaml` to its own environment's queue, so the
nightly clean-up runs in Preview as well as in Production, each on its own bucket. To run it now,
open the `cleanup` queue in the console, then the **Schedules** tab, and select **Run now**. Each
environment can hold 10 schedules on the Starter plan; this app uses one.

## Environment variables

| Variable                         | What it is for                                                                                                         | Created after the first deploy                |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `FILES_PASSWORD`                 | The password for uploading, listing and deleting files. Without it nobody can sign in.                                 | Yes, a secret per environment, as shown above |
| `AWS_ACCESS_KEY_ID`              | The access key ID of the environment's S3 credential. Laravel's S3 driver reads this name.                             | Yes, a secret per environment, as shown above |
| `AWS_SECRET_ACCESS_KEY`          | The secret access key of the same credential.                                                                          | Yes, a secret per environment, as shown above |
| `APP_KEY`                        | Laravel's encryption key: signs share links and encrypts the session cookie. Generated by the platform per environment. | Set by the platform; locally `php artisan key:generate` |
| `GIGADRIVE_STORAGE_FILES_SLUG`   | The slug of the `files` bucket, the name an S3 client sends. Set by the platform; locally copy it from the console.    | Set by the platform                           |
| `GIGADRIVE_QUEUE_SIGNING_SECRET` | The secret the clean-up route checks each queue delivery's signature with. Set by the platform; not needed locally.    | Set by the platform                           |

The S3 endpoint, `us-east-1` region and path-style addressing are fixed in
`config/filesystems.php`, since they are the same for every bucket.

## Run it locally

The app needs a bucket, and a bucket exists only once an environment has deployed, so deploy first
and create an S3 credential as described above. Then, with PHP 8.4 and Composer installed:

```bash
composer install
cp .env.example .env
php artisan key:generate
php artisan serve
```

Fill in `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `GIGADRIVE_STORAGE_FILES_SLUG` in `.env`.
The console lists the bucket's slug on the same S3 credentials page. Open <http://localhost:8000>
and sign in with the `FILES_PASSWORD` from `.env` (`change-me` until you change it). Files you
upload land in that environment's bucket.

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
config/filesystems.php                the files disk: Laravel's s3 driver on the File Storage endpoint
config/files.php                      the password, retention choices and the upload size limit
app/Files/StoredFile.php              builds and parses the keys that carry each file's expiry
app/Files/FileStore.php               lists, presigns, deletes and cleans up through the files disk
app/Files/QueueSignature.php          verifies the queue's delivery signature
app/Http/Controllers/FileController.php      the file list, upload URLs, share links and deletes
app/Http/Controllers/CleanupController.php   the push consumer that deletes expired files
app/Http/Middleware/RequirePassword.php      keeps everything but share links behind the password
routes/web.php                        the routes
resources/views/                      the Blade views
public/app.js                         the browser upload with a progress bar, and Copy link
```

**Uploading.** For each file, the page asks `/uploads` for a URL, sending the name, size and the
retention you picked. The app checks the size against the 500 MB limit in `config/files.php`,
chooses a key, and answers with a `PUT` URL presigned for that key that lasts 15 minutes. The
browser sends the file to File Storage with that URL and reloads the list. The limit is checked when
the URL is handed out: a presigned `PUT` cannot cap the size, so anyone signed in could send a
larger file to their URL.

**The key is the record.** A file uploaded on 5 December with seven days of retention is stored as
`20261212T1830Z/k7qm4ztb2xv1/contract-draft-v3.docx`: the time its retention ends in UTC, a random
ID, and the file name reduced to letters, digits, dots, hyphens and underscores. The list is one
paged `ListObjectsV2` walk of the bucket, which already carries every file's size and upload time.
Objects with other keys, such as ones you copy in with the AWS CLI, are not listed and never
deleted.

**Sharing.** Each file's link is a Laravel signed route, `/f/<key>`, that expires when the file's
retention ends, so anyone with the link can download the file until then without signing in. Each
click checks the object still exists and redirects to a presigned `GET` URL on the bucket that lasts
five minutes and saves the file under its name. Downloads through presigned URLs count against your
storage transfer allowance.

**Cleaning up.** At 03:00 Berlin time the `nightly` schedule sends `{ "kind": "cleanup" }` to the
`cleanup` queue, and the platform posts it to `/queues/cleanup` with an `x-gigadrive-queue-signature`
header. The route recomputes the HMAC from the raw body and the delivery headers with
`GIGADRIVE_QUEUE_SIGNING_SECRET` and answers `401` if it does not match or is more than five minutes
old. It then lists the bucket and deletes every file whose retention has ended, 1,000 keys per
`DeleteObjects` request. A run that throws answers `500`, and the queue retries it with backoff, up
to five attempts; a run must finish within the queue's 25-second visibility timeout. Deleted files
move to the bucket's trash, where they count toward stored bytes until the trash is purged after 30
days.

**Signing in.** `FILES_PASSWORD` is compared in constant time, and a wrong password is answered
after half a second, with five tries a minute per address. The session lives in an encrypted cookie
named `__Host-files_session` over HTTPS. It records when it signed in and a hash of the password it
used, so it stops working after seven days or as soon as the password changes.
