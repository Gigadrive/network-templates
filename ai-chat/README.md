# AI chat with a spending cap

A team chat app that streams answers from the AI Gateway, keeps every conversation in SQLite, and
stops each of its users at a monthly token allowance.

![A conversation with a streamed answer, the conversation list, and the monthly allowance meter at 21 percent](screenshot.png)

## What it shows off

- [AI Gateway](https://docs.gigadrive.de/network/ai-gateway/quickstart): every answer goes through
  the gateway's OpenAI-compatible chat completions endpoint, with `stream: true`. The app calls it
  through `@gigadrive/sdk`, which exchanges the application API key for an access token and renews
  that token before its five minutes run out, so a Function that lives for hours never sends an
  expired one. The model picker offers any [model ID](https://docs.gigadrive.de/network/ai-gateway/models)
  you list.
- [Streaming](https://docs.gigadrive.de/network/functions/streaming): the server route writes each
  piece of the answer as a line of newline-delimited JSON as soon as it arrives, and the browser
  renders it as it comes in.
- [Max duration](https://docs.gigadrive.de/network/functions/max-duration): `gigadrive.yaml` raises
  the Nuxt preset's 30-second limit to 300 seconds, so a long answer is not cut off. The app ends an
  answer itself after 280 seconds and says so, instead of letting the platform truncate it.
- [Databases](https://docs.gigadrive.de/network/databases/drizzle): a SQLite database named `main`
  holds accounts, sessions, conversations, messages and each user's monthly usage, through Drizzle.
  Migrations run in the build.
- [Budgets](https://docs.gigadrive.de/network/ai-gateway/budgets): a gateway budget is the ceiling
  for the whole app. The per-user allowance is counted in the app's own database, because a
  budget's `userId` means a member of your Gigadrive organization, not a person using the chat.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/ai-chat
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. The first deployment creates the Preview
database, empty, and the build migrates it (`Databases ready: main (1 created)` in the build log).

The app opens, but nobody can sign up and nothing can be asked yet. Now that the application exists:

1. **Create an API key for the AI Gateway.** In the [console](https://console.gigadrive.de), open
   the application, go to **Settings**, then **API keys**, and create a key with the
   `network:ai_gateway:chat` scope. Copy the client ID and secret: the secret is shown once. A key
   lasts 90 days unless you choose a longer expiry, up to 1 year (see
   [Rotating the key](#rotating-the-key)).
2. **Store three secrets.** Open the application's **Settings**, then **Variables**, and add each one
   to the **Preview** environment with **Secret** ticked:
   - `AI_GATEWAY_CLIENT_ID`: the key's client ID
   - `AI_GATEWAY_CLIENT_SECRET`: the key's secret
   - `CHAT_PASSWORD`: the access password your team will use to create accounts

   A secret can only live on the Production or Preview environment, not on the whole application.
   `gigadrive env set --sensitive` can store one too, but it needs the environment's ID, which the
   CLI does not show, so the console is the simpler route.
3. **Deploy again**, since variables reach the next deployment, not the running one:

   ```bash
   npx gigadrive@latest deploy
   ```

4. **Set a budget for the whole app once.** In the console, open the application, go to
   **AI Gateway**, then **Budgets**, and add a monthly cost cap. When it is reached, the gateway
   refuses requests before they reach a provider, and the app tells the user so. Setting it from
   code would need an organization key with the budgets scope, which this app has no reason to hold.

Open the deployment URL, choose **Create an account**, and enter a name, your own password and the
access password.

To run it in Production on your own domain, put this directory in a repository of your own and
import it in the console (Import from Git): pushes to `main` then deploy to Production and other
branches to Preview. Production gets its own, empty database, and needs the three secrets stored on
its own environment too.

### Rotating the key

An API key belongs to this one application and expires: after 90 days by default, or on the date you
pick, at most one year out. When it has expired, every message fails with "The app could not sign in
to the AI Gateway". There is no rotate button, so swap it in three steps before that date:

1. Create a second key with the same scope.
2. Replace `AI_GATEWAY_CLIENT_ID` and `AI_GATEWAY_CLIENT_SECRET` on each environment with the new
   values, and deploy again.
3. Delete the old key under **Settings**, **API keys** once its **Last used** time stops moving.

## Environment variables

| Variable                        | What it is for                                                                                                                                                  | Created after the first deploy |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `AI_GATEWAY_CLIENT_ID`          | The ID of an application API key with the `network:ai_gateway:chat` scope. Until it and the secret are set, the app shows a notice and sends nothing.             | Yes. The key belongs to the application, which the first deploy creates. |
| `AI_GATEWAY_CLIENT_SECRET`      | The key's `gdnet_secret_` value. Store it as a secret.                                                                                                          | Yes, with the ID.              |
| `CHAT_PASSWORD`                 | The shared access password needed to create an account. Sign-up is closed while it is unset; existing accounts can still sign in with their own password.       | No. You choose it, and set it once the application exists. |
| `MONTHLY_TOKEN_ALLOWANCE`       | Tokens each user may spend per calendar month (UTC), prompt and answer together. Defaults to `100000`.                                                          | No. Optional.                  |
| `AI_MODELS`                     | Comma-separated model IDs for the model picker. Defaults to `openai/gpt-4o-mini,anthropic/claude-haiku-4-5,google/gemini-3.5-flash`.                             | No. Optional.                  |
| `AI_DEFAULT_MODEL`              | The model a new conversation starts with. Must be one of `AI_MODELS`; defaults to the first.                                                                     | No. Optional.                  |
| `GIGADRIVE_DATABASE_MAIN_URL`   | The address of the `main` database. Injected by the platform into every build and Function; you never set it there. Locally it defaults to `file:local.db`.     | No. Injected by the platform.  |
| `GIGADRIVE_DATABASE_MAIN_TOKEN` | The token for the `main` database. Injected by the platform. A local SQLite file needs none.                                                                    | No. Injected by the platform.  |

The key is read from `AI_GATEWAY_CLIENT_ID` and `AI_GATEWAY_CLIENT_SECRET` because names starting
with `GIGADRIVE_` are reserved. Inside a Function, `GIGADRIVE_CLIENT_ID` and
`GIGADRIVE_CLIENT_SECRET` already hold the Function's own credential, which cannot call the AI
Gateway.

## Run it locally

You need Node.js 22 or newer and pnpm.

```bash
pnpm install
cp .env.example .env   # then fill in CHAT_PASSWORD and the two AI_GATEWAY_ values
pnpm db:migrate        # creates local.db
pnpm dev
```

Open <http://localhost:3000>. Locally the database is the SQLite file `local.db`, as
[Local development](https://docs.gigadrive.de/network/databases/local-development) describes. The
key works from your machine too: requests are billed to the application it belongs to.

To change the schema, edit `server/db/schema.ts`, run `pnpm db:generate`, and commit the new file in
`drizzle/`. The next deployment applies it to its environment's database before `nuxt build`.

## How it works

```text
gigadrive.yaml               the `main` database, and the Function with max_duration 300
drizzle.config.ts            Drizzle Kit, reading the injected database variables
drizzle/                     generated SQL migrations, applied by `pnpm build`
server/db/schema.ts          users, sessions, conversations, messages, monthly usage
server/api/chat.post.ts      checks the allowance, streams the answer, records the tokens
server/api/session.*.ts      create an account, sign in, sign out, and what the page needs
server/api/conversations/    list, open and delete conversations
server/utils/gateway.ts      the SDK client built from the API key
server/utils/allowance.ts    the per-user monthly counter: reserve, then settle
server/middleware/           refuses cross-site and non-JSON writes
scripts/remove-member.mjs    deletes one account and its data
app/pages/index.vue          the chat page: list, messages, model picker, allowance meter
```

- **Accounts.** Creating an account needs the shared `CHAT_PASSWORD`, a name and a password of your
  own; after that you sign in with your name and password. Passwords are hashed with scrypt
  (N=2^15, r=8, p=3, which needs 32 MB per check and fits a 256 MB Function; the parameters are
  stored with each hash). An unknown name takes as long to refuse as a wrong password, every failure
  waits a moment, and after five wrong passwords in a row a name can try again once a minute. The
  session cookie, `__Host-chat_session`, holds a random token of which the database stores only the
  SHA-256, is `Secure`, `HttpOnly` and `SameSite=Lax`, and lasts 30 days.
- **Cross-site requests.** Every app under `gigadrive.app` is the same site to a browser, so
  `SameSite` alone would let another app there post here with a signed-in user's cookie. A server
  middleware refuses any write whose `Sec-Fetch-Site` is not `same-origin` (or, without that header,
  whose `Origin` is another host), and any `POST` that is not `application/json`, which a plain HTML
  form cannot send.
- **A message.** `POST /api/chat` loads the last 20 messages of the conversation and reserves tokens
  before it calls the model: an estimate of the prompt plus the longest answer it will allow (at most
  2,048 tokens, less when less is left). The reservation is one database statement that fails when
  it would take the month's total past the allowance, so several requests sent at once cannot pass
  the cap together. It then waits for the first piece of the answer, so a refusal, such as an
  exhausted budget or an unknown model, comes back as an ordinary error and releases the
  reservation. Then it sends `start`, a `delta` line per piece, and `done` with the new allowance.
- **Counting.** When the answer ends, the reservation is replaced with the tokens the gateway
  reported, prompt and answer together, and the answer is saved with its count. If the user presses
  **Stop** or closes the tab, the app ends the gateway request, keeps the partial answer, and counts
  the prompt plus the text received at about three characters per token, because the gateway bills
  a cancelled request for what it used. The month's total can end above the allowance only by the
  amount a prompt's real token count exceeds that estimate; after that, requests are refused with
  the date the allowance resets. Deleting a conversation does not give tokens back.
- **Time limit.** Each request ends itself 280 seconds after it started, with a message saying the
  answer was cut off, before the platform's 300-second limit would truncate it silently.
- **Answers** are rendered as Markdown with raw HTML switched off, so nothing the model writes can
  run in the page. Images in an answer are shown as links, so none loads on its own and no image
  URL can carry conversation text to another server.

### Removing a member

There is no admin page. To remove someone, create a read-write token for the environment's database
(open the environment in the console, select **Databases**, choose `main`, then **Create token**, as
[Local development](https://docs.gigadrive.de/network/databases/local-development) describes), set
`GIGADRIVE_DATABASE_MAIN_URL` and `GIGADRIVE_DATABASE_MAIN_TOKEN` to it, and run:

```bash
node scripts/remove-member.mjs "Jonas Weber"
```

That deletes the account, its sessions, its conversations and its usage counts, which signs the
person out at once.
They can create a new account while they know `CHAT_PASSWORD`, so change that too and deploy again.
