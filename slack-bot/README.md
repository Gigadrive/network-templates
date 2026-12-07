# Slack bot

A Slack bot for your team: reminders with `/later`, async standups with `/standup` and a daily
digest, and answers in the thread when someone mentions it.

![A Slack conversation: a reminder with snooze buttons, the standup digest with a summary, and the bot answering a question in a thread](screenshot.png)

## What it shows off

- [Queues](https://docs.gigadrive.de/network/queues) with a
  [push consumer](https://docs.gigadrive.de/network/queues/push-consumers): Slack gives a bot
  three seconds to answer, so the Slack endpoints only check the signature, queue the job and
  answer. The platform then pushes each job to the consumer route, retries it when Slack or the AI
  Gateway is slow, and waits out Slack's rate limits without spending an attempt.
- [Delayed messages](https://docs.gigadrive.de/network/queues/sending-messages#delay-or-schedule-a-message):
  a reminder is one queue message delivered at its time, up to a year ahead. **Cancel** deletes the
  message; **Snooze** sends a new one. Nothing polls in between.
- [Schedules](https://docs.gigadrive.de/network/queues/schedules): `gigadrive.yaml` posts the
  standup nudge at 09:30 and the digest at 11:00 on weekdays, in `Europe/Berlin`, and cleans up at
  night.
- [Deduplication keys](https://docs.gigadrive.de/network/queues/sending-messages#deduplicate-repeated-sends):
  Slack sends an event again when it gets no answer in time; the event ID as the key keeps one.
- [AI Gateway](https://docs.gigadrive.de/network/ai-gateway): a mention is answered by a model,
  with the thread so far as context, and the digest opens with a summary of who is blocked.
- [Databases](https://docs.gigadrive.de/network/databases/libsql-client): reminders, standup
  updates and the standup channel live in SQLite, migrated in the build.
- [Hono](https://docs.gigadrive.de/network/frameworks/hono) on
  [Serverless Functions](https://docs.gigadrive.de/network/functions). The Function's
  [own credential](https://docs.gigadrive.de/network/oidc-federation/scopes) sends and cancels
  queue messages, with no API key.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/slack-bot
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. The first deployment creates the `main`
database and the `slack` queue with its three schedules, and the build creates the tables. To run
it in Production on your own domain, put this directory in a repository of your own and import it
in the console (Import from Git): pushes to `main` then deploy to Production and other branches to
Preview.

Slack keeps calling the address you give it, so use one that stays put: the Production URL of an
imported repository, or a custom domain. A deployment made with `gigadrive deploy` gets a new
Preview URL each time, which is fine for trying the bot: paste the manifest again after each deploy.

### Create the Slack app

1. Open the deployment URL. The bot's home page shows [`slack-manifest.yaml`](slack-manifest.yaml)
   with your address filled in. Select **Copy manifest**.
2. At [api.slack.com/apps](https://api.slack.com/apps), choose **Create New App**, then
   **From a manifest**, pick your workspace and paste it. The manifest sets up both commands, the
   mention event, the buttons and the bot's permissions. Slack's own `/remind` exists, so the
   reminder command is `/later`.
3. On **Basic Information**, copy the **Signing Secret**. Then choose **Install to Workspace** and,
   on **OAuth & Permissions**, copy the **Bot User OAuth Token** (`xoxb-...`).
4. Store both as secrets. In the [console](https://console.gigadrive.de), open the application's
   **Settings**, then **Variables**, and add each one to the **Preview** environment with
   **Secret** ticked:
   - `SLACK_SIGNING_SECRET`: the signing secret
   - `SLACK_BOT_TOKEN`: the bot token

   A secret can only live on the Production or Preview environment, not on the whole application.
   `gigadrive env set --sensitive --env <environment ID>` stores one too, but it needs the
   environment's ID, which the CLI does not show, so the console is the simpler route.
5. Deploy again, since variables reach the next deployment, not the running one:

   ```bash
   npx gigadrive@latest deploy
   ```

   With a new Preview URL, paste the manifest again under **App Manifest** in the Slack app.
6. Under **Event Subscriptions**, Slack shows the request URL as unverified until it has checked
   it; select **Retry** if it asks. In Slack, run `/standup here` in the channel that should get the
   standup nudge and digest, and mention `@Team Bot` anywhere to see what it can do.

The bot posts in public channels without being invited. In a private channel, invite it first with
`/invite @Team Bot`.

### Answers from the AI Gateway

Without a key, a mention gets the list of commands and the digest has no summary. To turn answers on:

1. In the console, open the application, go to **Settings**, then **API keys**, and create a key
   with the `network:ai_gateway:chat` scope. Copy the client ID and secret: the secret is shown
   once. A key lasts 90 days unless you choose a longer expiry, up to one year.
2. Store `AI_GATEWAY_CLIENT_ID` and `AI_GATEWAY_CLIENT_SECRET` on the environment as secrets, as
   above, and deploy again.
3. Set a monthly budget under the application's **AI Gateway**, then **Budgets**. Once it is
   reached, the gateway refuses requests and the home page lists the failed jobs.

There is no rotate button, so swap the key before it expires: create a second key with the same
scope, replace both variables on each environment, deploy again, and delete the old key once its
**Last used** time stops moving. An expired key shows up on the home page as failed jobs with "The
AI Gateway key was refused".

### Time zone

`/later at 14:30` and the day a standup update belongs to follow `TEAM_TIMEZONE`, `Europe/Berlin`
by default. The schedules read their own `timezone` in `gigadrive.yaml`; change both together.
Times the bot shows in Slack appear in each reader's own time zone.

### Schedules run in the environment that deployed them

A Preview deployment's schedules fire too, and go to the deployment currently serving Preview. A
schedule with no standup channel chosen does nothing, so this only matters when both Preview and
Production are connected to Slack. Each environment can hold 10 schedules on the Starter plan; this
app uses three. To stop one, switch it off on the queue's **Schedules** tab in the console.

## Environment variables

| Variable                        | What it is for                                                                                                         | Created after the first deploy |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `SLACK_SIGNING_SECRET`          | The Slack app's signing secret. Every request from Slack is checked against it; without it, every one is refused.     | Yes, with the Slack app        |
| `SLACK_BOT_TOKEN`               | The Bot User OAuth Token (`xoxb-...`). The queue consumer posts with it.                                              | Yes, with the Slack app        |
| `AI_GATEWAY_CLIENT_ID`          | Optional. The ID of an application API key with the `network:ai_gateway:chat` scope. Turns on answers and summaries. | Yes. The key belongs to the application, which the first deploy creates. |
| `AI_GATEWAY_CLIENT_SECRET`      | Optional. That key's secret.                                                                                           | Yes, with the ID               |
| `AI_MODEL`                      | Optional. The model that answers. Defaults to `openai/gpt-4o-mini`.                                                    | No, optional                   |
| `TEAM_TIMEZONE`                 | Optional. How `/later` reads clock times and which day a standup belongs to. Defaults to `Europe/Berlin`.             | No, optional                   |
| `GIGADRIVE_DATABASE_MAIN_URL`   | Set by the platform for the `main` database (with `GIGADRIVE_DATABASE_MAIN_TOKEN`). Locally, `file:local.db`.          | No, the platform sets it       |
| `PORT`                          | Local only: the port the server listens on. Deployments ignore it.                                                     | No                             |

The platform also sets `GIGADRIVE_QUEUE_SIGNING_SECRET`, which the consumer checks deliveries
against, and `GIGADRIVE_DEPLOYMENT_ID`, which tells the bot it runs in a deployment. No API key is
needed for the queue: the Function's own credential sends and cancels messages. The AI key lives
under its own names because names starting with `GIGADRIVE_` are reserved, and inside a Function
they hold that own credential, which cannot call the AI Gateway.

## Run it locally

```bash
pnpm install
cp .env.example .env    # then fill in SLACK_SIGNING_SECRET and SLACK_BOT_TOKEN
pnpm migrate
pnpm dev
```

The bot listens on <http://localhost:3000>. Slack must reach it over HTTPS, so point a tunnel at
that port and use the tunnel's address in the manifest, ideally in a second Slack app kept for
development. There is no queue on your machine, so each job runs in the same process right after
the request has answered, a reminder fires from a timer, and nothing retries. The schedules do not
run locally.

To try the endpoints without Slack, sign a request the way Slack does:

```bash
SECRET=<your SLACK_SIGNING_SECRET>
BODY='{"type":"url_verification","challenge":"hello"}'
TS=$(date +%s)
SIG=v0=$(printf 'v0:%s:%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/^.* //')
curl -X POST http://localhost:3000/slack/events \
  -H 'Content-Type: application/json' \
  -H "X-Slack-Request-Timestamp: $TS" \
  -H "X-Slack-Signature: $SIG" \
  --data "$BODY"
```

It answers `{"challenge":"hello"}`. A wrong secret, or a timestamp more than five minutes old,
gets `401`.

## How it works

```text
slack-manifest.yaml  the Slack app: commands, event, buttons and scopes
gigadrive.yaml       the database, the slack queue and its three schedules
src/
  index.ts           the Hono app; the platform runs it as one Function
  intake.ts          POST /slack/events, /slack/commands, /slack/interactions: verify, queue, answer
  verify.ts          Slack's request signature: HMAC-SHA256, five-minute window, constant-time compare
  when.ts            reads "in 20m", "tomorrow 9:00", "friday 16:00" in the team's time zone
  jobs.ts            the job types and the queue handle
  consumer.ts        POST /queues/slack: the push consumer that runs each job once
  reminders.ts       /later: create, deliver, list, cancel, snooze
  standup.ts         /standup, the morning nudge and the digest
  mention.ts         answers a mention in its thread
  slack.ts, ai.ts    the Slack Web API, response_url, and the AI Gateway
  page.ts            the home page: setup steps, the filled-in manifest and recent jobs
  db.ts, migrate.ts  SQLite tables, created by `pnpm build`
```

1. Slack posts to one of the three `/slack/...` URLs. The bot refuses a missing or wrong signature
   and a timestamp more than five minutes old with `401`, answers the URL check with its challenge,
   and answers a `/later` it cannot read right away with how to write it.
2. Anything else becomes one job on the `slack` queue, with Slack's event ID, trigger ID or action
   as the deduplication key, and the bot answers `200` as soon as the send returns. The first
   request to a new deployment takes the longest; opening the home page before you paste the
   manifest wakes it.
3. The platform pushes the job to `/queues/slack` as a signed request. The consumer checks that
   signature with the SDK's `handler`, runs the job and posts to Slack: in the channel or thread
   with `chat.postMessage`, or privately to the person through the command's `response_url`.
4. A Slack rate limit waits for Slack's `Retry-After` without spending an attempt. A network error,
   a Slack outage or a slow model is retried with backoff, five attempts in all. An error retrying
   cannot fix, such as a revoked token or a private channel the bot is not in, goes to the dead
   letters at once, and the home page lists it with Slack's error code.
5. `/later in 30m check the deploy` writes the reminder and sends a `later.due` job with `at` set to
   its time. When it comes due, the bot sends it to you as a direct message, or to the channel with
   `/later here ...`, with **Snooze 15 min** and **Snooze 1 hour**. **Cancel** and the snooze
   buttons only work for the person who set the reminder.
6. `/standup <update>` saves one update per person and day; sending another replaces it. At 09:30
   on weekdays the nudge asks the channel for updates, and at 11:00 the digest posts them all, with
   a short AI summary on top when there are at least two.

Delivery is at least once. A job that finished is recorded by its message ID and skipped when the
queue delivers it again; a job that failed halfway, after posting but before it was recorded, can
post twice on its retry.

The home page is public. It shows which variables are missing, the manifest, totals for the last
seven days and the last jobs with their outcome and error code, but no message text, names or
channels.
