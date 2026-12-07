# Spring Boot tasks

A team task board in Java and Spring Boot: add tasks, give them a person, a due date and a
priority, move them from To do to Done, and reach the same tasks from scripts through a JSON API.

![A team's board with five tasks to do, three in progress and three done, one of them overdue, and the form for adding a task above](screenshot.png)

## What it shows off

- [Containers](https://docs.gigadrive.de/network/configuration/containers): a Spring Boot 4 app on
  Java 25, built by its own multi-stage `Dockerfile` and run as a Function. Any language and
  framework that fits in an image deploys the same way.
- [Databases](https://docs.gigadrive.de/network/databases): the tasks live in the `main` SQLite
  database. Each query is one HTTPS request with the token the platform hands the Function, so
  there is no connection pool and no password to manage. There is no JDBC driver for this protocol,
  so `HranaDatabase.java` speaks it directly with the JDK's HTTP client, the way the JavaScript
  `@libsql/client` does.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/spring-boot-tasks
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. The first deployment creates the `main`
database and builds the image: Gradle compiles the app, and a short training run records the AOT
cache that makes each cold start faster (see [How it works](#how-it-works)).

The board stays locked until it has a password. Once the application exists, set it in the
[console](https://console.gigadrive.de) and deploy again:

1. Open the application's **Settings > Variables**, pick the Preview environment, and add
   `ADMIN_PASSWORD` with a long password, with **Secret** ticked. A secret variable belongs to one
   environment.
2. To use the JSON API, add `API_TOKEN` the same way, with a long random value such as the output
   of `openssl rand -hex 32`.
3. **Deploy again**, so the variables reach the Function:

   ```bash
   npx gigadrive@latest deploy
   ```

Then open the app and sign in. Changing `ADMIN_PASSWORD` signs everyone out.

To run it in Production on your own domain, put this directory in a repository of your own and
import it in the console (Import from Git): pushes to `main` then deploy to Production and other
branches to Preview. Production gets its own database, and needs the variables set for the
Production environment the same way.

## Environment variables

| Variable                        | What it is for                                                                                         | Created after the first deploy             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `ADMIN_PASSWORD`                | Password for the board. Without it every page stays locked.                                            | Yes, set it per environment as shown above |
| `API_TOKEN`                     | Bearer token for the JSON API under `/api`. Without it the API answers 401.                            | Yes, set it per environment as shown above |
| `GIGADRIVE_DATABASE_MAIN_URL`   | Address of the `main` database. Unset, the app uses the local file `tasks.db`.                         | Set by the platform                        |
| `GIGADRIVE_DATABASE_MAIN_TOKEN` | The Function's token for that database.                                                                | Set by the platform                        |
| `GIGADRIVE_DEPLOYMENT_ID`       | Without it the app knows it runs locally and sends its cookies without `Secure`, so `http://localhost` works. | Set by the platform                 |
| `PORT`                          | The port to listen on. Defaults to 8080, which `gigadrive.yaml` names.                                 | Set by the platform                        |

## The JSON API

Send `API_TOKEN` as a bearer token, and bodies as `application/json`:

```bash
curl https://<your-app>/api/tasks -H "Authorization: Bearer $API_TOKEN"

curl https://<your-app>/api/tasks -H "Authorization: Bearer $API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Renew the domain","assignee":"Lea","due":"2027-01-31","priority":"high"}'
```

| Request                   | What it does                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| `GET /api/tasks`          | Every task, as `{"tasks": [...]}`. Filter with `?status=todo`, `doing` or `done`, and `?assignee=` |
| `GET /api/tasks/{id}`     | One task                                                                                         |
| `POST /api/tasks`         | Adds a task. `title` is required; `notes`, `assignee`, `status`, `priority` and `due` are optional |
| `PATCH /api/tasks/{id}`   | Changes the fields you send. `"due": ""` clears the due date                                     |
| `DELETE /api/tasks/{id}`  | Deletes a task                                                                                   |

`status` is `todo`, `doing` or `done`, `priority` is `high`, `normal` or `low`, and `due` is a date
such as `2027-01-31`. A request the app cannot accept gets a 400 with `{"error": "..."}` saying why.

## Run it locally

Without Gigadrive Network's variables the app keeps its tasks in a local SQLite file, `tasks.db`, so
it runs with no account and no token. Copy the example variables first:

```bash
cp .env.example .env
```

With Java 17 or newer installed (Gradle downloads Java 25 for the app if you have another version):

```bash
./gradlew bootRun
```

Or in Docker, the way the platform runs it. Inside the container the database file is gone when the
container stops, unless you mount a directory for it:

```bash
docker build -t spring-boot-tasks .
docker run --rm -p 8080:8080 --env-file .env -v "$PWD/data:/data" \
  -e GIGADRIVE_DATABASE_MAIN_URL=file:/data/tasks.db spring-boot-tasks
```

Open <http://localhost:8080> and sign in with the password in `.env`. `./gradlew test` runs the
tests. To work against your hosted database instead, create a token for it in the console (the
database's **Create token**, which lasts up to 24 hours) and set `GIGADRIVE_DATABASE_MAIN_URL` and
`GIGADRIVE_DATABASE_MAIN_TOKEN` in `.env`.

Dependency versions are locked in `gradle.lockfile`. After changing a dependency, run
`./gradlew dependencies --write-locks` and commit the lockfile.

## How it works

```text
Dockerfile                  builds with Gradle on the JDK, runs on the JRE with an AOT cache
train.sh                    the training run that records the AOT cache during the image build
gigadrive.yaml              the Dockerfile Function, its route, and the main database
build.gradle.kts            Spring Boot, Spring Security, Thymeleaf and the SQLite driver
gradle.lockfile             every dependency version, pinned
src/main/java/com/example/tasks/
  TaskRepository.java       the SQL, and the table it creates on its first query
  TaskInput.java            checks and normalizes what a form or the API sends
  db/HranaDatabase.java     the hosted database over HTTPS
  db/SqliteFileDatabase.java  a local file, for running on your machine
  security/                 the session cookie, the cross-site check and both filter chains
  web/                      the board and task pages, sign-in, and the JSON API
src/main/resources/templates/  the pages (Thymeleaf)
```

**The database.** Each query is a POST to the database's `/v2/pipeline` with the statement and a
close, answered with the rows as JSON. An image build cannot reach the database, so the app creates
its table with `CREATE TABLE IF NOT EXISTS` on the first query each copy makes. The connection is
retried once when it cannot be opened; a request that failed after it was sent is not repeated,
since it may already have written.

**Sign-in.** The whole board is behind one password. Signing in sets a cookie that holds its issue
time and a signature keyed with the password, so it works on any copy of the Function and changing
the password ends every session. The server refuses a cookie older than 30 days. Deployed, the
cookie is named with the `__Host-` prefix, so the browser keeps it to this exact host over HTTPS. A
wrong password is answered after a second. Every form post must carry Spring Security's CSRF token,
and a post whose `Sec-Fetch-Site` or `Origin` names another site is refused before that, which
matters because every app on `*.gigadrive.app` counts as the same site to the browser. The API
takes no cookies, only its bearer token.

**Cold starts.** A Function stops when it has been idle for a while and starts again on the next
request, so start-up time is the delay the first visitor sees. During the image build, `train.sh`
starts the app once, signs in, uses the board and the API, and stops it; the JVM saves every class
those requests loaded into an AOT cache (`app.aot`), which each start then reads instead of loading
the classes again. The JVM ignores the cache if a jar's modification time differs from the one it
recorded, and Gigadrive Network sets every file's time to zero when it builds the Function's file
system, so `train.sh` sets the jars to that time before the training run. The JVM also runs with the
serial garbage collector and only the quick first-tier compiler, which suit the single vCPU a
Function gets.
