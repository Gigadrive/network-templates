# Code runner

Paste a snippet in Python, Node.js or Bash and run it in its own Linux microVM with no internet access, with the output streamed back to the browser as it is printed.

![A Python snippet running, with its output streamed into the panel on the right](./screenshot.png)

Use it as the base of a playground, a grading tool or a tool runner for an AI agent: the untrusted code runs in a throwaway machine, never in the app.

## What it shows off

- [microVMs](https://docs.gigadrive.de/network/microvms): every run creates a fresh microVM with [outbound traffic turned off](https://docs.gigadrive.de/network/microvms/ports-and-previews#outbound-traffic), writes the snippet into it, [runs it and streams its output](https://docs.gigadrive.de/network/microvms/commands), and stops it when the run ends, whether it finished, failed, hit the time limit or the browser went away.
- [A custom image](https://docs.gigadrive.de/network/microvms/images) defined in `image/Dockerfile`: Python 3.13, Node.js 22 and Bash with numpy, pandas, lodash, date-fns, zod, jq and bc preinstalled.
- [The Function's own credential](https://docs.gigadrive.de/network/oidc-federation/scopes): the app creates, runs and stops microVMs with no API key.
- [Streaming](https://docs.gigadrive.de/network/functions/streaming): output reaches the browser as server-sent events, and `gigadrive.yaml` raises [max duration](https://docs.gigadrive.de/network/functions/max-duration) to cover a whole run.
- [Databases](https://docs.gigadrive.de/network/databases): a SQLite database counts runs and wrong passwords, so the rate limits hold across every instance of the Function. Its tables are created in the build.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/code-runner
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the first run, and deploys it to the Preview environment. To run it in Production on your own domain, put the template's directory in a repository of your own and import it in the console (Import from Git): pushes to `main` then deploy to Production and other branches to Preview.

The app refuses every sign-in until it has a password. After the first deploy:

1. **Set the access password.** A sensitive variable has to be scoped to the Preview or Production environment, so the command takes that environment's ID. The console does the same without an ID: open the application's Settings > Variables, pick the environment and tick Secret.

   ```bash
   npx gigadrive@latest env set RUNNER_PASSWORD='a-long-shared-password' --sensitive --env <environment-id>
   ```

2. **Build the image** (optional, about two minutes). A Function cannot create images, so you build it once from your machine. The command uses the application linked by the first deploy:

   ```bash
   npx gigadrive@latest microvms images create code-runner --dockerfile image/Dockerfile --wait
   npx gigadrive@latest env set RUNNER_IMAGE=code-runner
   ```

   Without it, runs use the built-in images `python3.13`, `node22` and `debian12`, which have the languages but none of the extra packages. A custom image counts toward your plan's image limit (3 on Starter). If a build ends as `failed`, remove it with `npx gigadrive@latest microvms images rm code-runner` and run the create again.

3. **Deploy again**, because variables apply to the next deployment:

   ```bash
   npx gigadrive@latest deploy
   ```

Each run is billed as microVM usage: the CPU the snippet uses and 1 GiB of memory while the microVM runs, usually a few seconds. See [Limits and pricing](https://docs.gigadrive.de/network/microvms/limits-and-pricing).

## Environment variables

| Variable                                                                     | What it is for                                                                                                                                                                  | Created after the first deploy |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `RUNNER_PASSWORD`                                                            | The shared password everyone signs in with. Required. It also signs the session cookies, so changing it signs everyone out.                                                     | Yes                            |
| `RUNNER_IMAGE`                                                               | Name of the custom image built from `image/Dockerfile`, used for every language. Empty means the built-in images.                                                               | Yes, after the image build     |
| `RUNS_PER_HOUR`                                                              | Runs allowed per hour, counted separately for each signed-in session and each IP address (an IPv6 /64 counts as one). Runs that never got a microVM do not count. Default `20`. | No                             |
| `RUN_TIMEOUT_SECONDS`                                                        | Seconds a run may take before the program is killed, `1` to `120`. Default `20`.                                                                                                | No                             |
| `GIGADRIVE_CLIENT_ID`, `GIGADRIVE_CLIENT_SECRET`, `GIGADRIVE_APPLICATION_ID` | Local development only: an API key of the application, read by the SDK. A deployed Function gets its own credential and never needs these.                                      | Yes, see below                 |
| `PORT`                                                                       | Local development only: the port the server listens on. Default `3000`.                                                                                                         | No                             |

The platform also injects `GIGADRIVE_DATABASE_MAIN_URL` and `GIGADRIVE_DATABASE_MAIN_TOKEN` for the database. You never set them; locally the app falls back to a `local.db` file.

## Run it locally

You need Node.js 22.9 or later and pnpm, and an application on Gigadrive Network for the microVMs (deploy once first).

1. Create an API key for the application in the console with the scopes `network:microvms:read`, `network:microvms:write`, `network:microvms:exec` and `network:microvms:delete`. A key lasts 90 days unless you set an expiry of up to 365 days; when it runs out, create a new one and replace the two values. See [API keys](https://docs.gigadrive.de/platform/authentication/api-keys).
2. Copy `.env.example` to `.env.local` and fill in `RUNNER_PASSWORD`, the key's ID as `GIGADRIVE_CLIENT_ID`, its secret as `GIGADRIVE_CLIENT_SECRET`, and the application ID as `GIGADRIVE_APPLICATION_ID`.
3. Install and start:

   ```bash
   pnpm install
   pnpm dev
   ```

Open <http://localhost:3000>. `pnpm dev` builds the app, creates the tables in `local.db`, and rebuilds on every change. `pnpm build` followed by `pnpm start` runs it without watching.

## How it works

```text
gigadrive.yaml            the database, and the Function with a 300-second max duration
image/Dockerfile          the custom microVM image
public/index.html         the whole interface: sign-in, editor, examples, streamed output
src/main.ts               starts Nest
src/config.ts             reads and checks the environment variables
src/auth/                 password check, signed session cookie, same-origin check, guard
src/runs/runs.controller.ts   POST /api/run: validates, checks limits, streams events
src/runs/runner.service.ts    creates the microVM, runs the snippet, stops the microVM
src/runs/usage.service.ts     run and sign-in counts in SQLite
src/db/migrate.ts         creates the tables; `pnpm build` runs it
```

A run goes like this:

1. The browser posts the language and code to `/api/run`. The app checks the session cookie and the code (at most 64 KiB), then records the run in one database statement that succeeds only within the limits: one run in progress per session, two per IP address, and `RUNS_PER_HOUR` per session and per address. A refused run gets a plain JSON error.
2. The app creates a microVM from `RUNNER_IMAGE` (or the built-in image for the language) with `network: 'deny'`, 1 vCPU and 1 GiB of memory. It waits at most 45 seconds for it to start.
3. It writes the snippet to `/workspace` and runs it with `python3 -u`, `node` or `bash`, with `RUN_TIMEOUT_SECONDS` as the command timeout. Each chunk of output is forwarded as a server-sent event. After 256 KiB of output the program is stopped.
4. When the program exits, is killed, or the browser closes the connection, the app stops the microVM and records the result. The microVM's own timeout (boot time, run time and one more minute) stops it as well if the Function goes away first.

### Sign-in

Everyone signs in with the shared `RUNNER_PASSWORD`. The session cookie is HttpOnly, named `__Host-runner_session` over HTTPS, and holds the time it was issued: the server refuses it after 7 days, and changing the password signs everyone out. Every other app on `*.gigadrive.app` counts as the same site, so the app refuses any `POST` whose `Sec-Fetch-Site` header is present and not `same-origin` or whose `Origin` is another host, and reads only `application/json` bodies. A wrong password is answered after one second, and after 10 attempts in 15 minutes an address must wait.
