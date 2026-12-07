# Jigsaw party

A jigsaw puzzle for a group: pick a picture or upload a photo, share the link, and everyone moves pieces on the same table at the same time.

![A puzzle in progress, with two other players' cursors and names on the table](./screenshot.png)

## What it shows off

- [WebSockets on a Serverless Function](https://docs.gigadrive.de/network/functions/websockets): the Express server accepts upgrades with `ws`, and every move, cursor and fit is pushed to every player as it happens.
- [Sticky sessions](https://docs.gigadrive.de/network/functions/sticky-sessions): every player of one puzzle connects through a URL minted for the key `room:<code>`, so they all reach the same copy of the Function, which holds the table in memory.
- [Databases](https://docs.gigadrive.de/network/databases): puzzles and their saved state live in SQLite, migrated during the build, so a puzzle survives the copy that held it.
- [File Storage](https://docs.gigadrive.de/network/file-storage): uploaded photos go to a private bucket, and players get each one through a [signed URL](https://docs.gigadrive.de/network/file-storage/access-urls) the app mints.
- [Max duration](https://docs.gigadrive.de/network/functions/max-duration): `gigadrive.yaml` lets a socket stay open for 4 hours.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/jigsaw-party
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the directory, creates an application named after it on the first run, and deploys it to the Preview environment. The build creates the database, its tables and the `pictures` bucket. To run it in Production on your own domain, put this directory in a repository of your own and import it in the console (Import from Git): pushes to `main` then deploy to Production and other branches to Preview.

Nothing has to be set after the first deploy. Open the deployment, pick a picture and a piece count, and send the link to the people you want to play with.

## Environment variables

The app reads no variables of its own. These are the ones it uses:

| Variable                        | What it is for                                                                                             | Created after the first deploy |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `GIGADRIVE_DATABASE_MAIN_URL`   | The database address. Set by the platform; locally, `file:local.db`.                                       | No, the platform injects it    |
| `GIGADRIVE_DATABASE_MAIN_TOKEN` | The token for that database. Set by the platform; not needed for a local file.                             | No, the platform injects it    |
| `GIGADRIVE_DEPLOYMENT_ID`       | Tells the app it runs on Gigadrive Network, so it mints sticky socket URLs and stores photos in the bucket. | No, the platform injects it    |
| `PORT`                          | The local port. Deployments ignore it.                                                                     | No, local only                 |

The platform also injects the Function's own credential, which mints the sticky URLs and reads and writes the bucket with no key to create.

## Run it locally

Node.js 22 or later and pnpm:

```bash
pnpm install
cp .env.example .env
pnpm dev
```

`pnpm dev` creates the tables in `local.db` and starts the server on <http://localhost:3000>. Open a puzzle in two browser windows to play against yourself. Locally there is one process and no platform, so sockets connect to the page's own address, and uploaded photos are kept in the `uploads/` folder because File Storage has no local stand-in.

## How it works

```text
src/server.ts    Express routes, the photo upload and the WebSocket upgrade on /r/<code>/ws
src/rooms.ts     the live table per puzzle: holds, moves, snapping, scores, saving
src/puzzle.ts    the grid, the starting layout and the snapping distance
src/sticky.ts    mints the sticky socket URL for a puzzle, cached per copy
src/storage.ts   photos in the bucket (or uploads/ locally) and their signed URLs
src/db.ts        puzzles, their saved state and the hourly limits, in SQLite
src/migrate.ts   creates the tables; `pnpm build` runs it during every deployment
src/pages.ts     server-rendered HTML
public/          the start page, the table, and art.js, which draws the four built-in pictures
gigadrive.yaml   the database, the bucket, and the Function with a 4-hour max duration
```

1. Someone picks a built-in picture or a photo and a piece count. A photo is shrunk to 1800 pixels a side and cropped to between 1:2 and 2:1 in the browser, then uploaded to the `pictures` bucket. The server lays out the pieces around an empty frame and stores the puzzle under an eight-character code.
2. A player opens `/r/<code>`. The page asks `/r/<code>/socket` for the socket address: a sticky URL with the key `room:<code>`, on the deployment's own hostname. Every player of that puzzle gets a URL for the same key, so all their sockets reach one copy.
3. That copy loads the puzzle from the database and keeps it in memory. A player who picks up a piece holds it until they let go; their moves and cursor reach everyone else at most every 50 ms. When a piece is let go close to where it fits next to a neighbour, or close to its place in the frame, the copy joins them and tells everyone. Joined pieces move as one.
4. The table is written to the database at most two seconds after it changes, and straight away when the last player leaves or the puzzle is finished. A copy that stops loses at most those two seconds, and the next player to connect loads the puzzle again from the database.
5. When the last piece fits, everyone sees the time from the first move to the last and how many pieces each person fitted.

Each browser draws the pieces itself. The server sends the grid and a seed, and every browser cuts the same shapes from it, so the server never decodes a picture and the built-in ones are never downloaded.

Some details worth knowing:

- **Anyone with the link can play.** The eight-character code is the only key. Puzzles have no owner and cannot be locked; put a sign-in in front of `/r/<code>` if yours need one.
- **Limits instead of accounts.** Photos are JPEG, PNG or WebP of at most 4 MB, checked by their content rather than their name. Each visitor's IP address can start 10 puzzles an hour and the whole app 200; both numbers are in `src/config.ts`. The database stores a keyed hash of the address, never the address itself. A puzzle is limited to 16 people at once.
- **Old puzzles are cleaned up.** A puzzle nobody has opened for 30 days is deleted, with its photo, the next time someone starts a puzzle. Deleted photos stay in the bucket's [trash](https://docs.gigadrive.de/network/file-storage/trash) for 30 days.
- **Photos are private.** The page loads a photo from `/r/<code>/photo`, which redirects to a signed URL that lasts an hour. The bucket is never public.
- **Sockets close after 4 hours.** That is the platform's ceiling for a WebSocket, and `max_duration` is set to match. The page fetches a fresh sticky URL and reconnects to the same copy. The server pings every socket every 30 seconds, so a quiet table is not closed by the 15-minute idle timeout.
- **Avoid deploying during a game.** A sticky URL belongs to the deployment that minted it, so open sockets stay on the old deployment while players who load the page afterwards join the new one, and the two groups stop seeing each other's moves. Each side saves what it sees, and the last save wins. Reloading the page puts everyone on the new deployment.
- **Requests from other sites are refused.** Every app on `*.gigadrive.app` counts as the same site as yours. Starting a puzzle refuses a request whose `Sec-Fetch-Site` header is not `same-origin` or whose `Origin` names another host, so another page cannot use up a visitor's hourly limit.
