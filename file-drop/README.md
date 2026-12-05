# File drop

Upload a file from the browser straight into a private bucket and share it with a link that stops
working after the time you choose.

![The Files page: shared files with their expiry and download count, and two files in the trash](screenshot.png)

## What it shows off

- [Client-side uploads](https://docs.gigadrive.de/network/file-storage/client-side-uploads): the
  server opens an upload session and the browser sends the bytes to File Storage itself, in
  resumable chunks with a progress bar. The file never passes through the Function.
- [Access URLs](https://docs.gigadrive.de/network/file-storage/access-urls): the bucket is private,
  and every click on a share link mints a signed URL that lasts one minute.
- [Trash and restore](https://docs.gigadrive.de/network/file-storage/trash): deleting a file moves
  it to the bucket's trash, where you can restore it for 30 days.
- [Databases](https://docs.gigadrive.de/network/databases/libsql-client): each share is a row in a
  SQLite database, with its expiry and download count. The build creates the tables.
- [SvelteKit](https://docs.gigadrive.de/network/frameworks/sveltekit) on the Node adapter, with no
  API keys: the Function's [own credential](https://docs.gigadrive.de/network/oidc-federation/scopes)
  covers uploads, signed URLs, trash and restore.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/file-drop
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. The first deployment creates the `files`
bucket and the `main` database that `gigadrive.yaml` declares, and the build creates the tables.

Uploads stay locked until the app has a password, so a fresh deployment is never an open file host.
Once the application exists, set `UPLOAD_PASSWORD` and deploy again:

1. In the [console](https://console.gigadrive.de), open the application's **Settings > Variables**.
2. Add `UPLOAD_PASSWORD` with a long password, for the Preview environment, with **Secret**
   ticked. A secret variable belongs to one environment.
3. Deploy again with `npx gigadrive@latest deploy`.

With the CLI instead, pass the environment's ID:

```bash
npx gigadrive@latest env set UPLOAD_PASSWORD=<a long password> --sensitive --env <environment ID>
npx gigadrive@latest deploy
```

Signing in keeps a browser signed in for 30 days. Changing `UPLOAD_PASSWORD` signs everyone out.
Other apps on `gigadrive.app` count as the same site, so the app refuses any request that changes
something unless it comes from its own origin, and its upload API accepts JSON only.

To run it in Production on your own domain, put this directory in a repository of your own and
import it in the console (Import from Git): pushes to `main` then deploy to Production and other
branches to Preview. Production gets its own bucket and database, and needs `UPLOAD_PASSWORD` set
for the Production environment the same way.

## Environment variables

| Variable                        | What it is for                                                                                                  | Created after the first deploy                |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `UPLOAD_PASSWORD`               | Password for uploading and for the Files page. Without it, uploads stay locked. Share links work without it.   | Yes, set it per environment as shown above    |
| `MAX_UPLOAD_MB`                 | Largest file a person can upload, in megabytes. Optional, defaults to `100`.                                    | No, optional                                  |
| `GIGADRIVE_DATABASE_MAIN_URL`   | The `main` database. Injected by the platform; locally `file:local.db`.                                         | Set by the platform                           |
| `GIGADRIVE_DATABASE_MAIN_TOKEN` | The token for that database. Injected by the platform; not needed for a local file.                             | Set by the platform                           |
| `GIGADRIVE_CLIENT_ID`           | The Function's own credential for File Storage. Locally, the ID of an API key you create.                      | Set by the platform                           |
| `GIGADRIVE_CLIENT_SECRET`       | The secret of that credential. Locally, the API key's secret.                                                   | Set by the platform                           |
| `GIGADRIVE_APPLICATION_ID`      | The application whose bucket the app uses. Locally, your application's ID.                                     | Set by the platform                           |
| `STORAGE_ENVIRONMENT`           | Local development only: the environment whose bucket to use, such as `preview`. Leave it unset when deployed. | No, local only                                |

`MAX_UPLOAD_MB` is checked in the browser and again on the server. The upload session the server
opens accepts exactly the size the browser declared, so a larger file cannot be sent instead. The browser hashes
the whole file in memory before it uploads, which is why the default stays at 100 MB.

## Run it locally

```bash
pnpm install
cp .env.example .env
pnpm dev
```

`pnpm dev` creates the tables in `local.db` and starts the app on <http://localhost:5173>. Signing
in and the Files page work against the local database right away.

Uploads and downloads need the real bucket, since File Storage has no local emulator:

1. Deploy once, so the Preview environment's `files` bucket exists.
2. In the console, create an API key for the application with the scopes
   `network:storage_objects:read`, `network:storage_objects:write` and
   `network:storage_objects:delete`. A key lasts 90 days unless you choose another expiry of up to
   365 days; create a new one and replace both values when it runs out.
3. Put its ID and secret in `GIGADRIVE_CLIENT_ID` and `GIGADRIVE_CLIENT_SECRET`, and the
   application's ID in `GIGADRIVE_APPLICATION_ID`. Keep `STORAGE_ENVIRONMENT=preview`.

Files you upload locally land in the Preview bucket, while their share rows stay in `local.db`.

## How it works

```text
gigadrive.yaml                       declares the private `files` bucket and the `main` database
scripts/migrate.js                   creates the `shares` table; runs before every build and `pnpm dev`
src/env.ts                           every variable the server reads, with MAX_UPLOAD_MB's default
src/hooks.server.ts                  same-origin and JSON-only checks; password gate for `/files` and `/api/*`
src/lib/upload.ts                    browser side: hash, ask for an upload URL, send with tus, confirm
src/routes/api/uploads/+server.ts    validates the file and opens an upload session for its key
src/routes/api/uploads/[id]/complete/+server.ts   reads the session back and marks the share ready
src/routes/d/[id]/+server.ts         the share link: checks the row, mints a signed URL, redirects
src/routes/files/+page.server.ts     lists shares; stop sharing, trash and restore
src/lib/server/shares.ts             the SQL for the `shares` table
```

An upload goes like this:

1. The browser computes the file's SHA-256 and posts its name, size, digest and the chosen expiry
   to `/api/uploads`.
2. The server checks the password cookie and the size, picks the key `shares/<id>/<file name>`,
   stores a pending row, and opens an upload session for exactly that key, size and digest. It
   returns the session's signed URL, which is good for 15 minutes and for that one write.
3. The browser sends the bytes to that URL with `tus-js-client` in 8 MiB chunks and shows the
   progress.
4. The browser calls `/api/uploads/<id>/complete`. The server reads the session back, confirms it
   completed, records the object's ID, and starts the link's clock.

The share link is the app's own URL, `/d/<id>`, so it can outlive the one day a signed URL may last.
Each click checks that the share exists, is not in the trash and has not expired, counts the
download, and redirects to a signed URL that expires after one minute. An expired or trashed share
answers `410`, and an unknown one `404`. A link uses the hostname you uploaded from, and every
deployment has its own hostname, so hand out links from the application's production domain if
they should keep working after the next deploy.

**Stop sharing** ends a link early. An expired file stays in the bucket, and keeps counting as
stored data, until you trash it. **Trash**
moves the object to the bucket's trash and the link stops working. **Restore** puts it back, and the
link works again until its original expiry. File Storage deletes trashed objects for good after 30
days; restoring one after that removes its row and says so. Uploads left unfinished for a day are
cleaned up when the Files page loads: if their bytes landed, the object goes to the trash first.
