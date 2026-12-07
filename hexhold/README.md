# Hexhold

A turn-based strategy game for 2 to 6 players in the browser: explore a hidden island, found holds, gather grain and timber, and take your rivals' capitals.

![A game in round 22: Bram's blue holds in the north-east, the capital he just took from Cleo in the south, and his Spearband picked there with its reachable tiles and an attack preview](./screenshot.png)

## What it shows off

- [Queues](https://docs.gigadrive.de/network/queues/sending-messages): every turn has a time limit. When a turn starts, the app sends a message to the `turns` queue to arrive at the deadline, and the [push consumer](https://docs.gigadrive.de/network/queues/push-consumers) at `/queues/turns` ends the turn if nobody has. So a game moves on while every player is away, with no worker or timer of your own. A [schedule](https://docs.gigadrive.de/network/queues/schedules) on the same queue clears out old games every night.
- [Databases](https://docs.gigadrive.de/network/databases/libsql-client): games and seats live in SQLite, migrated during the build. Each game's board is one JSON column with a version number, so two copies of the Function changing the same game never overwrite each other.
- [WebSockets](https://docs.gigadrive.de/network/functions/websockets) and [sticky sessions](https://docs.gigadrive.de/network/functions/sticky-sessions): every player of a game connects through a URL minted for the key `game:<id>`, so all of them reach the same copy of the Function, which pushes each move to everyone as it lands.
- [Max duration](https://docs.gigadrive.de/network/functions/max-duration): `gigadrive.yaml` lets a socket stay open for the 4 hours the platform allows.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/hexhold
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the directory, creates an application named after it on the first run, and deploys it to the Preview environment. The first deployment creates the `main` database and the `turns` queue with its nightly schedule, and the build creates the tables. There is nothing to set afterwards: open the deployment, start a game and send the invite link.

To run it in Production on your own domain, put this directory in a repository of your own and import it in the console (Import from Git): pushes to `main` then deploy to Production and other branches to Preview.

A queue and its schedule belong to one environment, so Preview and Production each keep their own games and run their own cleanup.

## Environment variables

The app has no variables of its own to set.

| Variable                        | What it is for                                                                                                  | Created after the first deploy |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `GIGADRIVE_DATABASE_MAIN_URL`   | The `main` database. Set by the platform; locally, `file:local.db`.                                              | No, the platform injects it    |
| `GIGADRIVE_DATABASE_MAIN_TOKEN` | The token for that database. Set by the platform; not needed for a local file.                                   | No, the platform injects it    |
| `GIGADRIVE_DEPLOYMENT_ID`       | Tells the app it runs on Gigadrive Network, so it mints sticky socket URLs and sends deadlines to the queue. Leave it unset locally. | No, the platform injects it    |
| `PORT`                          | The local port. Deployments ignore it.                                                                           | No, local only                 |

The SDK also reads `GIGADRIVE_QUEUE_SIGNING_SECRET`, `GIGADRIVE_CLIENT_ID`, `GIGADRIVE_CLIENT_SECRET` and `GIGADRIVE_APPLICATION_ID`, which the platform injects into every deployed Function. They cover sending to the queue, verifying its deliveries and minting sticky URLs with no key to create. The app's own code never reads them.

## Run it locally

Node.js 22 or later and pnpm:

```bash
pnpm install
cp .env.example .env
pnpm dev
```

`pnpm dev` creates the tables in `local.db`, compiles the browser scripts, and starts the server on <http://localhost:3000>. Start a game in one browser window and open the invite link in another (a private window gets a seat of its own). Locally there is one process and no queue, so sockets connect to the page's own address and turn deadlines run on a timer inside the process. The queue consumer answers 404.

## How it works

```text
src/game/rules.ts      the rules: terrain, units, holds, moves, the fight rule, turns, victory
src/game/mapgen.ts     the seeded island generator and the start positions
src/game/hex.ts        hex grid geometry
src/game/view-types.ts what one player's browser is told about a game
src/view.ts            builds that view per seat, with fog of war applied on the server
src/games.ts           plays an action, starts a game, ends a turn at its deadline, the queue consumer
src/rooms.ts           the open sockets of each game on this copy, and their pushes
src/sticky.ts          mints the sticky socket URL, and nudges the copy holding a game's sockets
src/db.ts              games and seats in SQLite
src/migrate.ts         creates the tables; `pnpm build` runs it during every deployment
src/pages.ts           the start, invite and game pages
src/server.ts          Express routes and the WebSocket upgrade on /g/<id>/ws
src/client/            the game screen: the SVG map, the side panel, and the connection
public/                the stylesheet and the icon
gigadrive.yaml         the database, the turns queue and its schedule, and the Function
```

1. The host starts a game, picks a time per turn (2 minutes to 1 day) and a length (30, 60 or 100 rounds), and lands on their **seat link**, `/play/<token>`. There are no accounts: the token in that address is the seat. The database keeps only a hash of it.
2. Others open the invite link, pick a name and a banner, and get seat links of their own. The host starts the game once two or more have joined. The server generates the island from a random seed and places a Founder and a Pathfinder for each player.
3. Players take turns in seat order. The page sends each action (move, attack, found, build, end turn) to `POST /play/<token>/act`. The server reads the game, checks the action against the rules, and saves it only if nobody saved in between; otherwise it reads again and retries. The answer carries the player's new view.
4. After saving, the copy that took the action calls a sticky URL for `game:<id>` on its own deployment. That reaches the copy holding the game's sockets, which reloads the game and sends every player their own view. Each browser also checks in every 20 seconds, and a page that cannot open a socket at all asks for the game every 5 seconds instead.
5. When a turn starts, the app sends `{ kind: "deadline", game, seq }` to the `turns` queue with `at` set to the deadline and a deduplication key per turn. When it arrives and the game is still on that turn, the consumer ends it, which starts the next player's turn and sends the next message. A turn the player ended early has a new `seq`, so its message does nothing. If a message ever goes missing, the next browser to check in ends a turn more than 20 seconds overdue.

Some details worth knowing:

- **Fog of war is enforced on the server.** A player's view has `?` for every tile they have never seen, and other players' units and holds only where they can see now. Once the game ends, everyone sees the whole map.
- **The rules.** Woods and hills cost two moves; sea and crags cannot be crossed. A Founder founds a hold three or more steps from any other; your first one is your capital. Holds work one claimed tile per point of size, feeding themselves first and putting the rest into timber, and build one order at a time. In a fight the higher strength wins: the weaker side loses health equal to the difference, and a draw costs both one. Founders and Pathfinders are removed when a soldier attacks them. A soldier that walks into an undefended hold takes it.
- **How a game ends.** A player who holds every capital wins, once every other player still in the game has founded one. A player with no holds and no Founders is out. After the last round the highest score wins: one point per claimed tile, three per point of hold size, one per unit. A game also ends by score when nobody has played for three rounds, so an abandoned game stops sending queue messages.
- **Cost of the timer.** Each turn sends one queue message. A finished turn's message is delivered and does nothing, which is cheaper than cancelling it.
- **Cleanup.** At 03:20 Berlin time the `nightly-cleanup` schedule deletes lobbies nobody started within a week and games that ended 30 days ago.
- **Avoid deploying during a busy game.** A sticky URL belongs to the deployment that minted it, so open sockets stay on the old deployment for a while. Nothing is lost, since every action is saved first and each browser checks in every 20 seconds, but pushes reach those players late until they reload.
- **Requests from other sites are refused.** Every app on `*.gigadrive.app` counts as the same site as yours. Forms and actions refuse a request whose `Sec-Fetch-Site` header is not `same-origin` or whose `Origin` names another host, and actions are read only from `application/json` bodies. A socket carries no cookie: its first message must hold a seat token, so a page elsewhere that opens one can play for nobody. Pages send no referrer to other sites, so a seat link does not leak through an outbound link.
- **A seat link is the only key.** Anyone with it plays that seat. There is no way to recover a lost one, so the game page shows it with a copy button.
