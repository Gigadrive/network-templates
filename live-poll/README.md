# Live poll

Ask a room a question and watch the answers arrive live on the big screen, while the audience votes from their phones with nothing to install.

![The big screen in the middle of a vote: four answers with live bars, and a QR code with the join code](./screenshot.png)

## What it shows off

- [WebSockets on a Serverless Function](https://docs.gigadrive.de/network/functions/websockets): the Express server accepts upgrades with `ws`, and every vote is pushed to every screen as it lands.
- [Sticky sessions](https://docs.gigadrive.de/network/functions/sticky-sessions): every voter and screen of one poll connects through a URL minted for the key `poll:<code>`, so they all reach the same copy of the Function and see the same tally.
- [Databases](https://docs.gigadrive.de/network/databases): polls, each vote and the final results live in SQLite, migrated during the build.
- [Concurrency](https://docs.gigadrive.de/network/functions/concurrency) and [max duration](https://docs.gigadrive.de/network/functions/max-duration): `gigadrive.yaml` sizes the Function for a room of 500 and for sockets that stay open through a session.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/live-poll
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the directory, creates an application named after it on the first run, and deploys it to the Preview environment. The build creates the database and its tables. To run it in Production on your own domain, put this directory in a repository of your own and import it in the console (Import from Git): pushes to `main` then deploy to Production and other branches to Preview.

After the first deploy:

1. Set `PRESENTER_PASSWORD` to a long random password for each environment you use. In the console, open your application's **Settings > Variables**, add the variable, pick the environment and tick **Secret**.

2. Deploy again with `npx gigadrive@latest deploy`, since variables reach the next deployment.
3. Open the deployment, select **Presenter sign-in**, and create a poll. The big screen opens with the join code and a QR code.

### How many people fit in a room

One poll lives on one copy of the Function, and every open socket counts against your plan's Concurrency, summed across the Function:

| Plan       | Concurrency per Function | Room size    |
| ---------- | ------------------------ | ------------ |
| Starter    | 100 requests             | about 100    |
| Pro        | 500 requests             | about 500    |
| Enterprise | Increased                | 500 per copy |

A copy holds 250 WebSockets per 256 MB of memory, so the 512 MB in `gigadrive.yaml` holds 500. To go past 500 on Enterprise, raise `memory`. The big screen and each phone loading the page take a slot too, so plan for a few less than the figure. A connection refused at the limit gets status 429 and the page retries on its own.

## Environment variables

| Variable                      | What it is for                                                                 | Created after the first deploy |
| ----------------------------- | ------------------------------------------------------------------------------ | ------------------------------ |
| `PRESENTER_PASSWORD`          | The password for creating and closing polls. Until it is set, nobody can sign in. | Yes, set it yourself           |
| `GIGADRIVE_DATABASE_MAIN_URL` | The database address. Set by the platform; locally, `file:local.db`.           | No, the platform injects it    |
| `GIGADRIVE_DEPLOYMENT_ID`     | Tells the app it runs on Gigadrive Network, so it mints sticky socket URLs. Leave it unset locally. | No, the platform injects it    |
| `PORT`                        | The local port. Deployments ignore it.                                          | No, local only                 |

The platform also injects `GIGADRIVE_DATABASE_MAIN_TOKEN` for the database and the Function's own credential, which mints the sticky URLs with no key to create. Changing `PRESENTER_PASSWORD` signs the presenter out everywhere and ends the big screens' right to close polls.

## Run it locally

Node.js 22 or later and pnpm:

```bash
pnpm install
cp .env.example .env   # then set PRESENTER_PASSWORD
pnpm dev
```

`pnpm dev` creates the tables in `local.db` and starts the server on <http://localhost:3000>. Open a poll's big screen in one window and its join link in another, or on a phone on the same network. Locally there is one process and no platform to mint sticky URLs, so sockets connect to the page's own address.

## How it works

```text
src/server.ts    Express routes and the WebSocket upgrade on /p/<code>/ws
src/rooms.ts     the live tally per poll: votes, open sockets, broadcasts, closing
src/sticky.ts    mints the sticky socket URL for a poll, cached per copy
src/db.ts        polls, options and votes in SQLite
src/migrate.ts   creates the tables; `pnpm build` runs it during every deployment
src/auth.ts      presenter session, origin checks, the screen's presenter token, socket tickets, the voter cookie
src/pages.ts     server-rendered HTML
public/          the stylesheet and the scripts for the voting page and the big screen
gigadrive.yaml   the database, and the Function at 512 MB with a 4-hour max duration
```

1. The presenter creates a poll. It is stored with a six-character join code, and the big screen shows the code and a QR code for `/p/<code>` on whatever hostname the presenter opened.
2. A phone opens `/p/<code>`. The page asks `/p/<code>/socket` for the socket address: a sticky URL with the key `poll:<code>`, on the deployment's own hostname. Every phone and screen of that poll gets a URL for the same key, so all their sockets reach one copy.
3. That copy loads the poll, counts one vote per signed voter ID, and pushes the new tally to every socket, at most every 150 ms. Votes are also written to the database within half a second, so a copy that is retired or restarts loses at most the last half second of votes, and the next connection loads the poll again from the database.
4. The presenter closes the poll from the big screen. The copy stores the final count per option, sends the results to every phone and screen, and closes the sockets. `/p/<code>/results` reads them from the database from then on.

Some details worth knowing:

- **One vote per voter ID, not per person.** The voting page gets a voter ID from a cookie and signs it, and the poll accepts one vote per signed ID. That stops double taps and voting again after a reload. It does not stop someone who clears their cookies or loads the page from a script without them: each such page load brings a new ID and another vote. Put a sign-in in front of `/p/<code>` if a poll needs one vote per person.
- **Sockets close after 4 hours.** That is the platform's ceiling for a WebSocket, and `max_duration` is set to match. The page fetches a fresh sticky URL and reconnects to the same copy. The server pings every socket every 30 seconds, so a quiet room is not closed by the 15-minute idle timeout.
- **Avoid deploying during a live poll.** A sticky URL belongs to the deployment that minted it, so open sockets stay on the old deployment while phones that load the page afterwards join the new one, and each big screen shows only the votes on its own side. Votes from both sides are stored while the poll is open and all count when it closes. After the presenter closes it on one side, votes still cast on the other side are not counted: the next one tells that side the poll closed, and its phones and screens switch to the stored final results.
- **Requests from other sites are refused.** Every app on `*.gigadrive.app` counts as the same site as yours, so cookie settings alone do not keep another app there from posting to this one. Sign-in, sign-out, creating and deleting polls refuse a request whose `Sec-Fetch-Site` header is not `same-origin` or whose `Origin` names another host. A socket needs a short-lived ticket from `/p/<code>/socket` that names the page's origin, and the upgrade is refused when the browser's `Origin` differs. Over HTTPS the cookies use the `__Host-` prefix, a session expires on the server after seven days, and a wrong password is answered after half a second.
- **Only the presenter can close a poll.** The big screen gets a signed presenter token when the presenter has it open, and the copy holding the poll checks it, because the presenter's cookie does not travel to the deployment's own hostname.
