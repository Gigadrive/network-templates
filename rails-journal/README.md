# Rails journal

A small Rails 8 journal: dated notes with photos and files attached, behind one password.

![The journal's home page: notes grouped by day, with photo thumbnails](screenshot.png)

## What it shows off

- [Ruby on Rails](https://docs.gigadrive.de/network/frameworks/rails) on the Rails preset, unchanged:
  `config.ru` on Puma, 512 MB, and the compiled assets in `public/` served from the edge.
  `gigadrive.yaml` only declares the database and the bucket.
- [Databases](https://docs.gigadrive.de/network/databases): notes and Active Storage's records live
  in the environment's hosted SQLite database, reached through the
  [`activerecord-libsql`](https://rubygems.org/gems/activerecord-libsql) adapter. Rails stays on
  SQLite in production, and the build runs the migrations.
- [File Storage](https://docs.gigadrive.de/network/file-storage/uploading-objects): Active Storage
  keeps attachments in a private bucket through a small service that calls the File Storage API
  with the Function's [own credential](https://docs.gigadrive.de/network/oidc-federation/scopes),
  so there is no S3 key or API key to create.
- [Access URLs](https://docs.gigadrive.de/network/file-storage/access-urls): every photo and file
  link points at the app, which checks the session and redirects to a signed URL that lasts five
  minutes.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/rails-journal
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. The first deployment creates the `main`
database and the `attachments` bucket that `gigadrive.yaml` declares, and the build creates the
tables.

The journal stays locked until it has a password. Once the application exists, set one and deploy
again:

1. In the [console](https://console.gigadrive.de), open the application's **Settings > Variables**.
2. Add `JOURNAL_PASSWORD` with a long password, pick the Preview environment, and tick **Secret**.
   A secret variable belongs to one environment.
3. Deploy again with `npx gigadrive@latest deploy`.

Signing in keeps a browser signed in for 30 days. Changing `JOURNAL_PASSWORD` signs everyone out.

To run it in Production on your own domain, put this directory in a repository of your own and
import it in the console (Import from Git): pushes to `main` then deploy to Production and other
branches to Preview. Production gets its own database and bucket, and needs `JOURNAL_PASSWORD` set
for the Production environment the same way.

## Environment variables

| Variable                        | What it is for                                                                          | Created after the first deploy             |
| ------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------ |
| `JOURNAL_PASSWORD`              | The password that opens the journal. Without it the journal stays locked.              | Yes, set it per environment as shown above |
| `TIME_ZONE`                     | Optional. The Rails time zone notes are dated in, such as `Europe/Berlin`. Defaults to UTC. | No, optional                               |
| `RAILS_MAX_THREADS`             | Puma threads and database connections per copy. The Rails preset sets it to `5`.      | Set by the platform                        |
| `GIGADRIVE_DATABASE_MAIN_URL`   | The `main` database, read by `config/database.yml` in production.                      | Set by the platform                        |
| `GIGADRIVE_DATABASE_MAIN_TOKEN` | The token for that database.                                                            | Set by the platform                        |
| `GIGADRIVE_CLIENT_ID`           | The Function's own credential, which the storage service uses.                         | Set by the platform                        |
| `GIGADRIVE_CLIENT_SECRET`       | The secret of that credential.                                                          | Set by the platform                        |
| `GIGADRIVE_APPLICATION_ID`      | The application whose bucket the storage service addresses.                            | Set by the platform                        |
| `GIGADRIVE_API_BASE_URL`        | The File Storage API host. Defaults to `https://api.gigadrive.network`.                | Set by the platform                        |

`SECRET_KEY_BASE` needs no setting: the platform generates one per environment and keeps it across
deployments. The `GIGADRIVE_` variables only matter in production; on your machine the app uses a
SQLite file and the disk.

## Run it locally

You need Ruby 4.0 and Bundler.

```bash
bundle install
cp .env.example .env
bin/rails db:prepare
bin/dev
```

Open <http://localhost:3000> and sign in with the password from `.env`. Locally, notes go to
`storage/development.sqlite3` and attachments to `storage/`, as in any new Rails app, so nothing
needs a Gigadrive account.

## How it works

```text
gigadrive.yaml                                  declares the `main` database and the private `attachments` bucket
config/database.yml                             SQLite on your machine, the hosted database through the libSQL adapter in production
config/storage.yml                              the disk locally, the `attachments` bucket in production
lib/active_storage/service/gigadrive_service.rb Active Storage service: upload sessions, tus, signed URLs, trash
lib/tasks/gigadrive.rake                        runs `db:migrate` before `assets:precompile` in the build
config/application.rb                           no variants or analysis, jobs run inline
app/controllers/application_controller.rb       password session checks and the cross-origin refusal
app/controllers/notes_controller.rb             list, search, write, edit and delete notes
app/controllers/attachments_controller.rb       redirects to a fresh signed URL, removes a file
app/models/note.rb                              validations, search, and the storage key for each file
```

**Saving a note with files.** The form posts to the Function, which checks the limits first (10
files per note, 5 MB per save, since a request to a Function carries at most 6 MiB, and no empty
files). Each file gets the key `notes/<random>/<file name>`, with characters other than ASCII
letters, digits, dots, hyphens and underscores turned into hyphens. The storage service hashes it,
opens an upload session in the bucket for exactly that key, size and SHA-256, and sends the bytes
with one tus `PATCH`; File Storage checks the digest before the object exists. Only when every file
has arrived does the app save the note and its file records, in one transaction. If an upload or
the save fails, the note is not saved, the files that did arrive are deleted again, and the page
says File Storage could not be reached. Photos are shown as uploaded: the Ruby runtime has no
libvips, so Active Storage variants and image analysis are turned off.

**Showing a file.** Links go to `/files/<id>` on the app. It checks the session, finds the object,
asks File Storage for a signed URL that lasts five minutes, and redirects to it. Each running copy
of the app reuses a signed URL for up to four minutes, so a page of thumbnails does not sign every
image again. A signed URL cannot set a download name, so the browser decides from the file's type
whether to show it or download it, and a downloaded file is named after the end of its key: the
original name, with other characters replaced by hyphens. The app itself always shows the original
name. **Remove** and deleting a note move the objects to the bucket's
[trash](https://docs.gigadrive.de/network/file-storage/trash), where they stay restorable for 30
days.

**The database.** `activerecord-libsql` is a community adapter that Gigadrive does not maintain or
test; this template pins the version it was checked with. It sends every query over HTTPS to the
hosted database. Three settings keep it reliable: `prepared_statements: false`, because the adapter
fills in `?` placeholders itself and would also replace a `?` inside a value; `integer` rather than
`bigint` columns, which the adapter reads back as numbers; and no column defaults in the database,
whose values the adapter reads back with their SQL quotes. The Rails build step runs
`bin/rails assets:precompile` with the database variables set, and `lib/tasks/gigadrive.rake` makes
that run `db:migrate` first, so every deployment starts against its schema. Write migrations that
the previous deployment can live with, since it keeps serving until the new one is live. Every
branch deployed to Preview shares one Preview database, so a branch's migration changes it for all
of them; give a long-running branch its own environment, as
[Environments and forks](https://docs.gigadrive.de/network/databases/environments-and-forks)
describes.

**Signing in.** One password from `JOURNAL_PASSWORD`, compared in constant time; a wrong one is
answered after half a second, and each running copy of the app allows 10 sign-in attempts per five
minutes (the count lives in that copy's memory, so it is not a global limit). The session cookie is named
`__Host-journal_session` over HTTPS and holds the sign-in time and a fingerprint of the password,
which the server checks on every request. Forms carry Rails' CSRF token and Rails checks the
`Origin` header. Other apps on `gigadrive.app` count as the same site, so the app also refuses any
change whose `Sec-Fetch-Site` header is not `same-origin`.

No Solid Cache, Queue or Cable: the app was generated without them, caches in memory, and runs its
few jobs inline.
