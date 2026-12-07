# Discord bot

A Discord bot with reminders, button polls and AI answers, run as one Serverless Function that Discord calls over HTTPS.

![A server channel with a poll mid-vote, a reminder that just came due and an answer from /ask](screenshot.png)

## What it shows off

- [Serverless Functions](https://docs.gigadrive.de/network/functions) with [Hono](https://docs.gigadrive.de/network/frameworks/hono): the bot needs no always-on process. Discord sends every slash command and button press to `/interactions` as a signed request, and the Function answers it within Discord's three seconds.
- [Queues](https://docs.gigadrive.de/network/queues) with [push consumers](https://docs.gigadrive.de/network/queues/push-consumers): each reminder is one message [delayed](https://docs.gigadrive.de/network/queues/sending-messages#delay-or-schedule-a-message) up to a year ahead and cancelled when you cancel the reminder, and each `/ask` question is queued so the answer can take longer than three seconds.
- [discord.js](https://discord.js.org) for everything said to Discord: its HTTP packages build the commands and buttons (`@discordjs/builders`) and call Discord's API with its rate limits handled (`@discordjs/core`, `@discordjs/rest`). The `discord.js` package itself keeps a gateway connection open, which a Serverless Function does not, so the bot uses these instead.
- [Databases](https://docs.gigadrive.de/network/databases): reminders, polls and every vote in SQLite, migrated in the build.
- [AI Gateway](https://docs.gigadrive.de/network/ai-gateway): `/ask` answers through it, billed to your application.
- The [Function's own credential](https://docs.gigadrive.de/network/oidc-federation/scopes) sends and cancels queue messages, with no API key.

## Commands

| Command      | What it does                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `/remind`    | `/remind in:2h about:Deploy the hotfix` posts a reminder in the channel later, mentioning you. From one minute to a year ahead. |
| `/reminders` | Lists your upcoming reminders, only to you, with a menu to cancel one.                                                     |
| `/poll`      | A question with two to five answers as buttons. The tally updates with every vote; press your answer again to take the vote back. The asker, or anyone who can manage messages in the channel, ends it. |
| `/ask`       | Answers a question with an AI model in the channel. 20 questions per person per UTC day (`ASK_DAILY_LIMIT` in `src/config.ts`).                                   |

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/discord-bot
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the first run, and deploys it to the Preview environment. The first deployment creates the `reminders` and `answers` queues and the `main` database declared in `gigadrive.yaml`, and the build migrates the database. To run it in Production on your own domain, put this directory in a repository of your own and import it in the console (Import from Git): pushes to `main` then deploy to Production and other branches to Preview.

Discord calls one fixed address, so give the bot one that stays put: the Production URL of an imported repository, or a custom domain. A deployment made with `gigadrive deploy` gets a new Preview URL each time, and Discord would keep calling the old one. Preview is fine for trying the bot out, as long as you update the address after each deploy.

### Connect it to Discord

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications). From **General Information**, copy the **Application ID** and the **Public Key**. Under **Bot**, select **Reset Token** and copy the token.
2. Store them on the environment you deployed to. In the console, open the application's **Settings** > **Variables**, pick the environment, and add each one, ticking **Secret** for the token:

   ```bash
   npx gigadrive@latest env set DISCORD_PUBLIC_KEY=<public key>
   npx gigadrive@latest env set DISCORD_APPLICATION_ID=<application id>
   npx gigadrive@latest env set DISCORD_BOT_TOKEN=<bot token> --sensitive --env <environment id>
   ```

   A sensitive variable must name its environment (Preview for `gigadrive deploy`, Production for pushes to `main`), which is why the console is the simpler route for the token.
3. Deploy again with `npx gigadrive@latest deploy`. Variables reach the next deployment, not the running one.
4. Open the deployment URL. The bot's setup page shows the interactions endpoint, `https://<your-app>/interactions`. Paste it into **Interactions Endpoint URL** on the application's **General Information** page and save. Discord saves it only after the bot has answered a signed test request, and later sends forged requests now and then to check that the bot refuses them.
5. Register the commands from your machine. Put the application ID and bot token in `.env` (see [Run it locally](#run-it-locally)), then:

   ```bash
   pnpm install
   pnpm register
   ```

   Run it again whenever you change `src/commands.ts`. `pnpm register -- --guild <server id>` registers them in one server only, which suits trying out changes.
6. Select **Add to a server** on the setup page and pick a server. The bot asks only to view channels and send messages.

### Turn on `/ask`

`/ask` needs an AI Gateway key, which belongs to the application the first deploy created. Without one, `/ask` tells people it is not set up, and the other commands work as before.

1. In the [console](https://console.gigadrive.de), open the application, go to **Settings** > **API keys**, and create a key with the `network:ai_gateway:chat` scope. Copy the client ID and secret: the secret is shown once. A key lasts 90 days unless you choose a longer expiry, up to one year.
2. Store them on the environment, both as secrets: `AI_GATEWAY_CLIENT_ID` and `AI_GATEWAY_CLIENT_SECRET`.
3. Deploy again.

When the key expires, `/ask` answers that the key was refused. There is no rotate button, so swap it before that date: create a second key with the same scope, replace both variables on each environment, deploy again, and delete the old key once its **Last used** time stops moving. To cap what the gateway may spend, add a budget under the application's **AI Gateway** > **Budgets**.

## Environment variables

| Variable                                       | What it is for                                                                                                                  | Created after the first deploy |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `DISCORD_PUBLIC_KEY`                           | The application's public key. Every request to `/interactions` is checked against it; without it the bot answers none.          | No, it comes from Discord      |
| `DISCORD_APPLICATION_ID`                       | The application's ID, for the install link on the setup page and for `pnpm register`.                                           | No, it comes from Discord      |
| `DISCORD_BOT_TOKEN`                            | The bot's token. Posts reminders and registers commands. Store it as a secret. Without it, `/remind` says it is not set up.     | No, it comes from Discord      |
| `AI_GATEWAY_CLIENT_ID`                         | Optional. The ID of an application API key with the `network:ai_gateway:chat` scope, for `/ask`.                                 | Yes                            |
| `AI_GATEWAY_CLIENT_SECRET`                     | Optional. That key's secret. Store it as a secret.                                                                              | Yes, with the ID               |
| `ASK_MODEL`                                    | Optional. The AI Gateway [model ID](https://docs.gigadrive.de/network/ai-gateway/models) `/ask` uses. Default `openai/gpt-4.1-mini`. | No                             |
| `GIGADRIVE_DATABASE_MAIN_URL`                  | Set by the platform for the `main` database (with `GIGADRIVE_DATABASE_MAIN_TOKEN`). Set it yourself only locally, to `file:local.db`. | No, the platform sets it       |
| `PORT`                                         | Local only: the port the server listens on. Deployments ignore it.                                                              | No                             |

The platform also sets `GIGADRIVE_QUEUE_SIGNING_SECRET`, which the consumers check every delivery against, and `GIGADRIVE_DEPLOYMENT_ID`, which tells the bot it runs in a deployment and should use the queues. The AI Gateway key lives under its own names because `GIGADRIVE_CLIENT_ID` and `GIGADRIVE_CLIENT_SECRET` already hold the Function's own credential inside a Function, which can send queue messages but cannot call the AI Gateway.

## Run it locally

You need Node.js 22 or later and pnpm.

```bash
pnpm install
cp .env.example .env    # then fill in the Discord values, and the AI Gateway key for /ask
pnpm dev
```

`pnpm dev` creates the tables in `local.db` and starts the bot on <http://localhost:3000>. Discord must reach it over HTTPS, so run a tunnel to port 3000 and paste the tunnel's address plus `/interactions` as the endpoint of a second Discord application kept for development; the deployed bot keeps its own. There is no queue on your machine to push messages back, so `/ask` is answered in the same process, and reminders fire from a timer that ends when you stop `pnpm dev`.

## How it works

```text
src/
  app.ts           the Hono app; the platform calls its fetch handler as one Function
  server.ts        serves the same app on your machine
  interactions.ts  POST /interactions: checks Discord's signature and routes each command and button
  remind.ts        /remind, /reminders, the cancel button and menu, and the reminders consumer
  poll.ts          /poll and its buttons
  ask.ts           /ask and the answers consumer
  queues.ts        the two queues, and what replaces them locally
  discord.ts       the signature check, and Discord's API through discord.js
  commands.ts      the commands as discord.js builders, which `pnpm register` sends
  register.ts      `pnpm register`
  setup-page.ts    GET /: the endpoint address, what is still missing, the install link
  db.ts, migrate.ts  reminders, polls, votes and /ask counts in SQLite, created by `pnpm build`
gigadrive.yaml     the `reminders` and `answers` queues and the `main` database
```

1. Discord posts each interaction to `/interactions` with an Ed25519 signature over the timestamp and the body. The bot checks it with the public key and refuses a missing or wrong signature, or one older than five minutes, with `401`.
2. **`/remind`** stores the reminder and sends a message to the `reminders` queue, delayed until it is due, then answers only to you with the time and a **Cancel reminder** button. When it is due, the platform pushes the message to `/queues/reminders`. The consumer marks the reminder sent and posts it in the channel, mentioning you. If the bot can no longer post there, it sends the reminder as a direct message instead. Cancelling marks the reminder cancelled and deletes the scheduled message, and a cancelled reminder is never posted even if its message is already on its way.
3. **`/poll`** stores the poll and answers with the question and a button per answer. Each press writes your vote and answers by redrawing the message with the new tally, all within the three seconds, so no queue is involved. **End poll** shows the final results and removes the buttons.
4. **`/ask`** counts the question against your daily allowance, queues it and answers at once with a deferred reply, which Discord shows as "thinking". The platform pushes the question to `/queues/answers`; the consumer asks the AI Gateway and replaces the "thinking" message through the interaction's webhook, which Discord accepts for 15 minutes. A rate limit or an outage at the gateway is retried twice, a few seconds apart, before the message says the bot could not answer.
5. Both consumers check the platform's signature on each delivery with the SDK's `handler`, and refuse anything unsigned.

Some details worth knowing:

- **A reminder is posted at most once.** The consumer claims it in the database before posting, so a repeated delivery of its message posts nothing. When Discord is down or rate-limits the bot, the claim is released and the queue tries again after the wait Discord asks for; if the Function stopped between the claim and the post, that one reminder would be lost rather than posted twice.
- **Reminders that fail stay in the queue's dead letters.** When Discord refuses the bot's token, or the bot can neither post in the channel nor message you, the reminder is dead-lettered with Discord's answer, and you can read it on the queue's page in the console.
- **The setup page is public.** It shows the endpoint address, the install link and which variables are set, never their values.
