# Durable research agent

Ask a research question and an agent plans, searches and reads sources, runs small calculations in a sandbox, and writes a cited report, as a durable workflow that keeps going when you close the tab.

![A finished report on heat pumps and gas boilers, with the agent's plan and tool calls in the activity panel on the right](./screenshot.png)

## What it shows off

- [Workflow SDK on Queues](https://docs.gigadrive.de/network/queues/workflow-sdk): the research is a workflow of durable steps. `createWorkflowQueue()` from `@gigadrive/sdk` delivers each workflow message to the app through a [push queue](https://docs.gigadrive.de/network/queues/push-consumers) declared in `gigadrive.yaml`, so a step that fails is retried and a run keeps going after the browser is closed.
- [Databases](https://docs.gigadrive.de/network/databases/libsql-client): the World's storage and streaming half lives in the app's SQLite database. Runs, steps, events and the progress stream are tables next to the app's own, through `@libsql/client` and Drizzle. Migrations run in the build.
- [AI Gateway](https://docs.gigadrive.de/network/ai-gateway/quickstart): every model call (plan, next action, outline, each section) goes through the gateway with an application API key.
- [microVMs](https://docs.gigadrive.de/network/microvms): each question gets two microVMs. One reads Wikipedia and web pages; the other runs Python the model writes, with [outbound traffic turned off](https://docs.gigadrive.de/network/microvms/ports-and-previews#outbound-traffic). The app [runs commands](https://docs.gigadrive.de/network/microvms/commands) in them with the Function's own credential, and stops both when the question is answered.
- [Streaming](https://docs.gigadrive.de/network/functions/streaming): the page follows the agent as server-sent events read from the workflow's stream, and picks up where it left off after a reload.
- A spending cap: a daily limit on questions and tokens for the whole app, and a token budget per question, counted in the database so a public demo cannot be drained.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/research-agent
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the first run, and deploys it to the Preview environment. The first deployment creates the Preview database, empty, and the build migrates it (`Databases ready: main` in the build log). It also creates the workflow queue (`Provisioned queues from config`).

To run it in Production on your own domain, put the template's directory in a repository of your own and import it in the console (Import from Git): pushes to `main` then deploy to Production and other branches to Preview. Production gets its own, empty database, and needs the secrets below stored on its own environment too.

The app opens, but nobody can sign in and nothing can be asked yet. Now that the application exists:

1. **Create an API key for the AI Gateway.** In the [console](https://console.gigadrive.de), open the application, go to **Settings**, then **API keys**, and create a key with the `network:ai_gateway:chat` scope. Copy the client ID and secret: the secret is shown once. A key lasts 90 days unless you choose a longer expiry, up to one year (see [Rotating the key](#rotating-the-key)).
2. **Store three secrets.** Open the application's **Settings**, then **Variables**, pick the **Preview** environment, and add each one with **Secret** ticked:
   - `RESEARCH_PASSWORD`: the password everyone signs in with
   - `AI_GATEWAY_CLIENT_ID`: the key's client ID
   - `AI_GATEWAY_CLIENT_SECRET`: the key's secret

   `npx gigadrive@latest env set NAME=value --sensitive --env <environment-id>` does the same, but needs the environment's ID, so the console is the simpler route.

3. **Deploy again**, since variables reach the next deployment, not the running one:

   ```bash
   npx gigadrive@latest deploy
   ```

Open the deployment URL, sign in, and ask a question. In our tests a run took one to two minutes and used 15,000 to 27,000 tokens with the default model.

With the default caps, at most 16 questions can be in progress at once, since each holds back 60,000 of the day's 1,000,000 tokens until it ends. The daily cap in the app counts tokens, not money. To cap what the gateway may spend in a month, add a budget in the console under the application's **AI Gateway**, then **Budgets**: past it, the gateway refuses requests and the question stops with that error.

### Rotating the key

When the key has expired, every question stops at its first step with an error from the AI Gateway. There is no rotate button, so swap it before that date:

1. Create a second key with the same scope.
2. Replace `AI_GATEWAY_CLIENT_ID` and `AI_GATEWAY_CLIENT_SECRET` on each environment with the new values, and deploy again.
3. Delete the old key under **Settings**, **API keys** once its **Last used** time stops moving.

## Environment variables

| Variable                                                                     | What it is for                                                                                                                                                         | Created after the first deploy |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `RESEARCH_PASSWORD`                                                          | The shared password everyone signs in with. Sign-in is turned off while it is unset. It also signs the session cookies, so changing it signs everyone out.              | No. You choose it, and set it once the application exists. |
| `AI_GATEWAY_CLIENT_ID`                                                       | The ID of an application API key with the `network:ai_gateway:chat` scope. Without it every question stops at its first step.                                         | Yes. The key belongs to the application, which the first deploy creates. |
| `AI_GATEWAY_CLIENT_SECRET`                                                   | The key's secret. Store it as a secret.                                                                                                                                | Yes, with the ID.              |
| `RESEARCH_MODEL`                                                             | The AI Gateway [model ID](https://docs.gigadrive.de/network/ai-gateway/models) every step uses. It must support JSON output. Default `openai/gpt-4.1-mini`.             | No. Optional.                  |
| `RUNS_PER_DAY`                                                               | Questions the whole app accepts per UTC day. Default `20`.                                                                                                             | No. Optional.                  |
| `TOKENS_PER_DAY`                                                             | AI Gateway tokens the whole app may use per UTC day, prompt and answer together. Default `1000000`.                                                                    | No. Optional.                  |
| `TOKENS_PER_RUN`                                                             | Tokens one question may use. It is held back from the daily allowance when the question is accepted, and the unused part is given back when it ends. Default `60000`.  | No. Optional.                  |
| `WORKFLOW_V2_TIMEOUT_MS`                                                     | How long one workflow delivery keeps starting new steps before handing the run to the next message, read by the Workflow SDK. `gigadrive.yaml` sets it to `5000`.       | No. Set in `gigadrive.yaml`.   |
| `GIGADRIVE_DATABASE_MAIN_URL`, `GIGADRIVE_DATABASE_MAIN_TOKEN`               | The `main` database. Injected by the platform into every build and Function; you never set them there. Locally the URL is `file:local.db` and needs no token.          | No. Injected by the platform.  |
| `GIGADRIVE_CLIENT_ID`, `GIGADRIVE_CLIENT_SECRET`, `GIGADRIVE_APPLICATION_ID` | Local development only: an API key of the application, which the SDK uses to start microVMs. A deployed Function gets its own credential and never needs these.         | Yes, see below.                |
| `GIGADRIVE_DEPLOYMENT_ID`                                                    | Set by the platform in every Function. The app uses the Gigadrive queue when it is present and the Workflow SDK's local queue when it is not; the queue adapter pins each run to this deployment. | No. Set by the platform.       |
| `GIGADRIVE_QUEUE_SIGNING_SECRET`                                             | Set by the platform in every Function of an environment. The queue adapter checks each workflow delivery's signature with it.                                        | No. Set by the platform.       |

The gateway key is read from `AI_GATEWAY_CLIENT_ID` and `AI_GATEWAY_CLIENT_SECRET` because inside a Function, `GIGADRIVE_CLIENT_ID` and `GIGADRIVE_CLIENT_SECRET` already hold the Function's own credential, which can start microVMs and send queue messages but cannot call the AI Gateway.

## Run it locally

You need Node.js 22 or newer and pnpm, and an application on Gigadrive Network for the microVMs and the gateway (deploy once first).

1. Create an API key for the application in the console with the scopes `network:ai_gateway:chat`, `network:microvms:read`, `network:microvms:write`, `network:microvms:exec` and `network:microvms:delete`. See [API keys](https://docs.gigadrive.de/platform/authentication/api-keys).
2. Copy `.env.example` to `.env.local`. Fill in `RESEARCH_PASSWORD`, the key's ID and secret as both `AI_GATEWAY_CLIENT_ID`/`AI_GATEWAY_CLIENT_SECRET` and `GIGADRIVE_CLIENT_ID`/`GIGADRIVE_CLIENT_SECRET`, and the application ID as `GIGADRIVE_APPLICATION_ID`.
3. Install and start:

   ```bash
   pnpm install
   pnpm db:migrate   # creates local.db
   pnpm dev
   ```

Open <http://localhost:3000>. Locally the database is the SQLite file `local.db`, as [Local development](https://docs.gigadrive.de/network/databases/local-development) describes, and the Workflow SDK's local queue stands in for Gigadrive Queues: it posts each workflow message to the dev server. Model calls and microVMs are real and billed to the application the key belongs to.

To change the schema, edit `src/db/schema.ts`, run `pnpm db:generate`, and commit the new file in `drizzle/`. The next deployment applies it before `next build`.

## How it works

```text
gigadrive.yaml                      the database, the workflow queue, and WORKFLOW_V2_TIMEOUT_MS
src/instrumentation.ts              builds the World and hands it to the Workflow SDK at startup
src/world/                          the World: SQLite storage and streams, plus the queue
src/workflows/research.ts           the workflow: plan, up to 8 tool calls, outline, sections
src/workflows/steps.ts              the durable steps, each a model call or a tool call
src/lib/sandbox.ts                  the two microVMs: web search and fetch, and offline Python
src/lib/gateway.ts                  AI Gateway calls, charged to the question's token budget
src/lib/usage.ts                    the daily cap: reserve a question's tokens, settle at the end
src/app/actions.ts                  sign in, sign out, and ask (checks the cap, starts the run)
src/app/api/research/[id]/events/   the progress stream as server-sent events
src/app/api/workflow/route.js       where the queue delivers workflow messages
```

A question goes like this:

1. **Asking.** The app checks the question (10 to 500 characters) and reserves one question and `TOKENS_PER_RUN` tokens in a single database statement that fails past either daily limit, so several people asking at once cannot pass the cap together. It then starts the workflow and opens the question's page.
2. **Planning and tools.** The workflow asks the model for a plan, then for one action at a time: search Wikipedia, read a page, run Python, or start writing. Searches and page reads run in a microVM that can reach the internet, with a 12-second limit. Python runs in a second microVM with no network, as an unprivileged user, with a 10-second limit and its output cut to 4,000 characters; afterwards every process that user still runs is killed, so nothing a program left in the background carries over to the next run. Each microVM is started in a step of its own the first time a tool needs it and reused for the rest of the question. The agent starts writing after 8 tool calls, or when half the question's tokens are spent.
3. **Writing.** It outlines the report and writes each section from its notes, citing sources as `[n]`. The report is saved, every microVM the question started is stopped (found by its metadata, so one whose id was never saved is stopped too), and the tokens the question did not use go back to the day's allowance. If anything fails for good, the question is marked as stopped with the reason and the same clean-up runs. Each microVM's own 20-minute timeout stops it if the app never gets that far.
4. **Durability.** Every step's result is recorded in the database as it finishes, so a retried or redelivered message replays what is done and runs only what is left. A failing gateway call with a rate limit or a server error is retried after 10 seconds. Each step is one model call, one microVM start or one tool call, and each queue delivery stops starting new steps after 5 seconds and leaves the rest to the next message, so a delivery stays well inside the queue's 60-second visibility timeout, which sits below the route's 90-second `maxDuration`.
5. **Abandoned runs.** A run can end without reaching its clean-up: cancelled, failed outside a step, or out of queue attempts. Each time the list or a question's page loads, the app checks the questions still in progress against their workflow run. A question whose run is over, that never got a run after 2 minutes, or that is still going after 30 minutes is marked as stopped, its unused tokens go back, and its microVMs are stopped.
6. **Following along.** Each step writes progress to the run's stream. The page reads it from `/api/research/<id>/events` as server-sent events, numbered by position. The connection ends after 25 seconds, under the platform's default request limit, and the browser reconnects with the last number it received, so a reload or a dropped connection continues where it was.

### Sign-in

Everyone signs in with the shared `RESEARCH_PASSWORD`. The session cookie is HttpOnly, named `__Host-research_session` over HTTPS, and holds the time it was issued, signed with a key derived from the password: the server refuses it after 7 days, and changing the password signs everyone out. A wrong password is answered after a short delay. Every other app on `*.gigadrive.app` counts as the same site, so the app refuses any sign-in, sign-out or question whose `Sec-Fetch-Site` header is present and not `same-origin`, or whose `Origin` is another host.

Reports are rendered from a small Markdown subset as plain React elements, so nothing a model or a web page writes can become HTML in the app.

---

[A Gigadrive Network template](https://gigadrive.de/network/templates/research-agent)
