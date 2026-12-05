# Webhook relay

Accepts webhooks from Stripe, GitHub and any service that signs with HMAC, checks each signature,
queues the event and answers `202` at once, then forwards it to your own endpoints with retries.

![The relay's dashboard with recent deliveries and a dead letter](screenshot.png)

## What it shows off

- [Queues](https://docs.gigadrive.de/network/queues) with a
  [push consumer](https://docs.gigadrive.de/network/queues/push-consumers): the platform sends
  each event back to the app as a signed request, retries failures with backoff, and keeps the
  ones that run out of attempts as dead letters you can resend from the dashboard.
- [Deduplication keys](https://docs.gigadrive.de/network/queues/sending-messages#deduplicate-repeated-sends):
  when a provider sends the same event again, it is queued once.
- The [Function's own credential](https://docs.gigadrive.de/network/oidc-federation/scopes): it
  sends messages, lists dead letters and resends them, with no API key.
- [Databases](https://docs.gigadrive.de/network/databases): a SQLite delivery log behind the
  dashboard, migrated in the build.
- [Express](https://docs.gigadrive.de/network/frameworks/express) on
  [Serverless Functions](https://docs.gigadrive.de/network/functions), and
  [sensitive environment variables](https://docs.gigadrive.de/network/environment-variables/sensitive-values)
  for the signing secrets.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/webhook-relay
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. The first deployment creates the `webhooks`
queue and the `main` database declared in `gigadrive.yaml`. To run it in Production on your own
domain, put this directory in a repository of your own and import it in the console (Import from
Git): pushes to `main` then deploy to Production and other branches to Preview.

Register webhook endpoints with providers only on an address that stays put: the Production URL of
an imported repository, or a custom domain. A deployment made with `gigadrive deploy` gets a new
Preview URL each time, so an endpoint registered on it stops receiving events after the next
deploy. Preview is fine for trying the relay with its built-in test destination.

The relay accepts nothing until you configure it. After the first deploy:

1. Copy the ID of the environment you deployed to (Preview for `gigadrive deploy`, Production for
   pushes to `main`) from the console. A sensitive variable must name its environment, and only
   Production and Preview can hold one. The console does the same without an ID: open the
   application's **Settings** > **Variables**, pick the environment, and tick **Secret**.
2. Set the dashboard password and the secret of each source you use, in the console or with the
   CLI. A source without a secret refuses every webhook.

   ```bash
   npx gigadrive@latest env set ADMIN_PASSWORD=<a long password> --sensitive --env <environment id>
   npx gigadrive@latest env set STRIPE_WEBHOOK_SECRET=whsec_... --sensitive --env <environment id>
   npx gigadrive@latest env set GITHUB_WEBHOOK_SECRET=<secret> --sensitive --env <environment id>
   npx gigadrive@latest env set GENERIC_WEBHOOK_SECRET=$(openssl rand -hex 32) --sensitive --env <environment id>
   npx gigadrive@latest env set RELAY_SIGNING_SECRET=$(openssl rand -hex 32) --sensitive --env <environment id>
   ```

3. Say where each source's events go. `{self}` stands for the relay's own address, so
   `{self}/test-destination/orders` always reaches the running deployment's test destination:

   ```bash
   npx gigadrive@latest env set 'RELAY_DESTINATIONS={"stripe":["https://api.example.com/webhooks/stripe"],"github":"https://ci.example.com/hooks/github","generic":"{self}/test-destination/orders"}'
   ```

   The CLI has no update command: to change a variable that exists, run
   `npx gigadrive@latest env rm <NAME>` first, or edit it in the console.

4. Deploy again with `npx gigadrive@latest deploy`. Variables reach the next deployment, not the
   running one.

Then open the deployment URL, sign in, and copy each source's endpoint from the dashboard into the
provider: `https://<your-app>/hooks/stripe` as a Stripe webhook endpoint,
`https://<your-app>/hooks/github` as a GitHub webhook with content type `application/json`.

To try the relay before your own endpoints exist, point a source at its built-in test destination,
`{self}/test-destination/<name>`. It answers `200` and records what it received. Add
`?status=503` to watch retries, or `?status=404` to send the event straight to the dead letters.
`GET /test-destination/<name>` lists what it received, once you are signed in. It accepts only
requests the relay signed, so it is off until `RELAY_SIGNING_SECRET` is set.

## Environment variables

| Variable                      | What it is for                                                                                                                                 | Created after the first deploy |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `STRIPE_WEBHOOK_SECRET`       | The Stripe endpoint's signing secret (`whsec_...`). Without it, `/hooks/stripe` answers `404`.                                                 | Yes                            |
| `GITHUB_WEBHOOK_SECRET`       | The secret set on the GitHub webhook. Without it, `/hooks/github` answers `404`.                                                               | Yes                            |
| `GENERIC_WEBHOOK_SECRET`      | A secret you share with any other sender. Without it, `/hooks/generic` answers `404`.                                                          | Yes                            |
| `RELAY_DESTINATIONS`          | JSON mapping `stripe`, `github` or `generic` to one URL or a list; `{self}` is the relay's own address. A source with no destination answers `404`. | Yes                            |
| `RELAY_SIGNING_SECRET`        | Optional. Signs every forwarded request with `X-Relay-Signature`, so your endpoints can tell it came from the relay. Turns on the test destination. | Yes                            |
| `ADMIN_PASSWORD`              | The dashboard password. The dashboard stays closed until it is set, and changing it signs everyone out.                                       | Yes                            |
| `GIGADRIVE_DATABASE_MAIN_URL` | Set by the platform for the `main` database (with `GIGADRIVE_DATABASE_MAIN_TOKEN`). Set it yourself only locally, to `file:local.db`.         | No, the platform sets it       |
| `PORT`                        | Local only: the port the server listens on. Deployments ignore it.                                                                             | No                             |

The platform also sets `GIGADRIVE_QUEUE_SIGNING_SECRET`, which the consumer checks deliveries
against, `GIGADRIVE_DEPLOYMENT_ID`, which tells the relay it runs in a deployment, and
`GIGADRIVE_URL`, the deployment's own address that `{self}` stands for. No API key is
needed: the Function's own credential covers sending, listing and resending messages in its own
environment.

## Run it locally

```bash
pnpm install
cp .env.example .env    # then fill in GENERIC_WEBHOOK_SECRET, RELAY_SIGNING_SECRET and ADMIN_PASSWORD
pnpm migrate
pnpm dev
```

Open <http://localhost:3000> and sign in. There is no queue on your machine to push events back,
so locally the relay forwards each event as soon as it has answered, once, without retries,
deduplication or dead letters. The example `.env` forwards `generic` events to the built-in test
destination. Send one signed the way a sender would:

```bash
SECRET=<your GENERIC_WEBHOOK_SECRET>
ID=order-A-1001
BODY='{"order":"A-1001","total":129.50}'
TS=$(date +%s)
SIG=$(printf '%s.%s.%s' "$TS" "$ID" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/^.* //')
curl -X POST http://localhost:3000/hooks/generic \
  -H 'Content-Type: application/json' \
  -H "X-Webhook-Id: $ID" \
  -H "X-Webhook-Timestamp: $TS" \
  -H "X-Webhook-Signature: sha256=$SIG" \
  -H 'X-Webhook-Event: order.created' \
  --data "$BODY"
```

The generic scheme signs `<timestamp>.<id>.<body>` with HMAC-SHA256, so a replayed request cannot
pass deduplication with a new ID. The same command against your deployment URL goes through the
queue.

## How it works

```text
src/
  server.ts            the Express app and its routes; the platform runs it as one Function
  intake.ts            POST /hooks/:source: checks the signature, queues the event, answers 202
  providers.ts         signature checks for Stripe, GitHub and the generic HMAC scheme
  consumer.ts          POST /queues/webhooks: the queue's push consumer
  delivery.ts          forwards one event to its destinations and decides retry or dead letter
  dashboard.ts         sign-in, the dashboard, and the resend buttons
  test-destination.ts  a destination to try the relay with
  db.ts, migrate.ts    the delivery log in SQLite, created by `pnpm build`
gigadrive.yaml         the `webhooks` queue and the `main` database
```

1. A provider posts to `/hooks/stripe`, `/hooks/github` or `/hooks/generic`. The relay refuses a
   body over 1 MiB with `413`, the most a queue message holds, and a missing or wrong signature
   with `401`. Stripe and generic signatures older than five minutes are refused too.
2. The raw body goes into the `webhooks` queue, with the provider's event ID (Stripe's `evt_...`,
   GitHub's `X-GitHub-Delivery`, or the signed `X-Webhook-Id`) as the deduplication key. A repeat within three
   days returns the first message's ID with `"duplicate": true`. The relay answers `202` as soon as
   the send returns.
3. The platform pushes the message to `/queues/webhooks` as a signed request. The relay checks that
   signature with `verifyQueueSignature` from `@gigadrive/sdk` and posts the body to every
   destination of the source, with its original content type and `X-Relay-Event-Id`, which stays
   the same on every attempt: use it to ignore repeats.
4. When every destination answers `2xx`, the message is acknowledged. A redirect (`3xx`), a `5xx`,
   `408`, `409`, `425` or `429`, a timeout after 10 seconds or a network error makes the relay
   answer `502`, and the queue retries after 5 seconds, doubling up to 15 minutes, for 10 attempts
   in all. When every failing destination answered another `4xx`, the event goes to the dead
   letters at once, because retrying will not change the answer; when any of them may still
   recover, the whole event is retried. A retry skips the destinations that already accepted the
   event.
5. The dashboard lists the dead letters from the queue. **Resend** gives one a fresh round of
   attempts; dead letters are kept for 7 days.
6. The dashboard is behind `ADMIN_PASSWORD`. The session lasts seven days and changing the
   password signs everyone out. Form posts from any other origin are refused, including other apps
   on `gigadrive.app`, and a wrong password is answered after half a second.

### Checking the relay's signature

With `RELAY_SIGNING_SECRET` set, each forwarded request carries
`X-Relay-Signature: t=<unix seconds>,v1=<hex>`, where `v1` is the HMAC-SHA256 of `<t>.<raw body>`
keyed with that secret. Recompute it over the raw body, compare in constant time, and refuse a `t`
more than five minutes old. `verifyForward` in `src/providers.ts` does exactly this.

### Limits worth knowing

- Delivery is at least once. A crash after a destination answered but before the log was written
  sends that event to it again on the retry.
- Queued messages, dead letters included, count against your plan's
  [queued data allowance](https://docs.gigadrive.de/network/queues/limits-and-pricing), 25 MiB on
  Starter.
- The delivery log keeps 30 days and the dashboard shows the last 50 events.
