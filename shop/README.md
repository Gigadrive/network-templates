# Shop

A small online shop in Next.js: products with photos, a cart, a checkout that takes the order and
tells the buyer how to pay, and an admin area to manage products and move orders along.

![The storefront: eight ceramics with their photos and prices, one of them sold out](screenshot.png)

## What it shows off

- [Serverless Functions](https://docs.gigadrive.de/network/frameworks/nextjs): the whole Next.js app
  runs as one Function. Every change, from adding to the cart to uploading a photo, is a Server
  Action.
- [Databases](https://docs.gigadrive.de/network/databases/drizzle): products and orders live in a
  SQLite database named `main`, used through Drizzle and migrated in the build. Checkout takes the
  stock and records the order in one transaction, so two buyers can never both get the last item.
- [File Storage](https://docs.gigadrive.de/network/file-storage/buckets): product photos go into a
  public bucket named `photos`, uploaded with the Function's
  [own credential](https://docs.gigadrive.de/network/oidc-federation), so there is no key to create.
- [Image optimization](https://docs.gigadrive.de/network/cdn-and-edge/image-optimization): every
  `next/image` on the site is resized at the edge from the bucket's CDN URL and sent as AVIF or WebP.
  The `images` block in `next.config.ts` is the policy.
- [Queues](https://docs.gigadrive.de/network/queues/sending-messages): each unpaid order sends one
  message to the `orders` queue, delayed until its hold ends. When it arrives, an order that is
  still unpaid is cancelled and its items go back into stock.

The shop takes no card payments. The buyer chooses a bank transfer or paying on pickup, and you
mark the order paid in the admin area once the money is there.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/shop
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. The first deployment creates the `main`
database, the `photos` bucket and the `orders` queue that `gigadrive.yaml` declares, and the build
creates the tables.

The admin area stays locked, and checkout stays closed, until you set the variables. Now that the
application exists, set them and deploy again:

```bash
npx gigadrive@latest env set ADMIN_PASSWORD=<a long password>
npx gigadrive@latest env set "SHOP_NAME=Fernhill Ceramics"
npx gigadrive@latest env set CURRENCY=EUR
npx gigadrive@latest env set 'BANK_TRANSFER_DETAILS=Fernhill Ceramics\nIBAN DE89 3704 0044 0532 0130 00\nBIC COBADEFFXXX'
npx gigadrive@latest env set 'PICKUP_DETAILS=Studio 4, Hafenstraße 12, Hamburg\nThursdays and Fridays, 10:00 to 18:00'
npx gigadrive@latest deploy
```

Set at least one of `BANK_TRANSFER_DETAILS` and `PICKUP_DETAILS`; each one you set becomes a payment
choice at checkout. Then open `/admin` on the new deployment's URL, sign in, add a product and give
it a photo or two.

These commands set the variables for every environment of the application. To store
`ADMIN_PASSWORD` as a sensitive value that nobody can read back, set it per environment instead,
with `--env <environment ID> --sensitive`. The console does the same without an ID: open the
application's **Settings**, then **Variables**, pick the environment and tick **Secret**.

To run it in Production on your own domain, put this directory in a repository of your own and
import it in the console (Import from Git): pushes to `main` then deploy to Production and other
branches to Preview. Production gets its own database, bucket and queue, all empty, and needs the
variables set for it too.

Every deployment gets its own hostname, and an order's page lives at the hostname the buyer checked
out on. Give buyers the application's production domain, so their order links keep working after
the next deploy.

## Environment variables

| Variable                         | What it is for                                                                                                                                         | Created after the first deploy |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| `ADMIN_PASSWORD`                 | The password for `/admin`. It also keys the session cookie, so changing it signs everyone out. Without it, the admin area stays locked.               | No. You choose it, and set it once the first deploy has created the application. |
| `SHOP_NAME`                      | The name in the header and the page titles. Defaults to `Shop`.                                                                                       | No, optional                   |
| `CURRENCY`                       | The one currency every price is in, as an ISO 4217 code such as `EUR`, `USD` or `JPY`. Defaults to `EUR`. Each order keeps the currency it was placed in. | No, optional                   |
| `BANK_TRANSFER_DETAILS`          | The account buyers pay into, shown on the order page with the amount and the order number as reference. Write `\n` for a line break.                  | No. Set this, `PICKUP_DETAILS`, or both |
| `PICKUP_DETAILS`                 | Where and when buyers collect their order and pay. Write `\n` for a line break.                                                                       | No. As above                   |
| `HOLD_HOURS`                     | How long an unpaid order keeps its items before it is cancelled and they go back on sale. Defaults to `72`; `0` keeps unpaid orders until you cancel them. Fractions work, such as `0.05` for three minutes while you try it out. | No, optional |
| `GIGADRIVE_DATABASE_MAIN_URL`    | The address of the `main` database. Injected by the platform; locally `file:local.db`.                                                                | No, injected by the platform   |
| `GIGADRIVE_DATABASE_MAIN_TOKEN`  | The token for that database. Injected by the platform; a local file needs none.                                                                       | No, injected by the platform   |
| `GIGADRIVE_CLIENT_ID`            | The Function's own credential, which uploads and deletes photos and sends queue messages. Locally, leave it unset, or use an API key's ID.            | No, injected by the platform   |
| `GIGADRIVE_CLIENT_SECRET`        | The secret of that credential. Locally, the API key's secret.                                                                                         | No, injected by the platform   |
| `GIGADRIVE_APPLICATION_ID`       | The application the credential acts for. Locally, your application's ID.                                                                              | No, injected by the platform   |
| `GIGADRIVE_DEPLOYMENT_ID`        | Tells the app it runs in a deployment, the only place it schedules releases of unpaid orders.                                                          | No, injected by the platform   |
| `GIGADRIVE_QUEUE_SIGNING_SECRET` | Checks that a delivery to `/api/queues/orders` really comes from the platform. Anything else gets `401`.                                              | No, injected by the platform   |
| `STORAGE_ENVIRONMENT`            | Local development only: the environment whose `photos` bucket an API key on your machine uses, such as `preview`. Leave it unset when deployed.      | No, local only                 |

A change to a variable reaches the next deployment, so deploy again after you set one. `env set`
does not replace a variable that exists: run `npx gigadrive@latest env rm <NAME>` first. An order
always shows the bank or pickup details as they are now, so update them before you change accounts.

## Run it locally

You need Node.js 22 or newer and pnpm.

```bash
pnpm install
cp .env.example .env.local   # then pick an ADMIN_PASSWORD
pnpm db:migrate              # creates local.db
pnpm dev
```

Open <http://localhost:3000/admin> to add products, and <http://localhost:3000> for the shop.
Locally the database is the SQLite file `local.db`, as
[Local development](https://docs.gigadrive.de/network/databases/local-development) describes, and
photos are kept in `.local-photos/` and served by the app itself. Unpaid orders are not released on
your machine: the queue delivers only to a deployment, so cancel them in the admin area instead.

To try the real `photos` bucket from your machine, deploy once, then create an API key for the
application in the console with the scopes `network:storage_objects:read`,
`network:storage_objects:write` and `network:storage_objects:delete`. Put its ID and secret in
`GIGADRIVE_CLIENT_ID` and `GIGADRIVE_CLIENT_SECRET`, the application's ID in
`GIGADRIVE_APPLICATION_ID`, and set `STORAGE_ENVIRONMENT=preview`. A key lasts 90 days unless you
choose another expiry of up to 365 days; create a new one and replace both values when it runs out.

To change the schema, edit `src/db/schema.ts`, run `pnpm db:generate`, and commit the new file in
`drizzle/`. The next deployment applies it before `next build`. The old deployment keeps serving
until the new one is live, so add a column before code uses it, and drop one only after the code
has stopped reading it.

## How it works

```text
gigadrive.yaml                    the `main` database, the public `photos` bucket, the `orders` queue
next.config.ts                    the image policy, and room for a photo in a Server Action
drizzle/                          generated SQL migrations, applied by `pnpm build`
src/db/schema.ts                  products, photos, orders and order lines
src/lib/orders.ts                 checkout, the order states, and scheduling the release
src/lib/cart.ts                   the cart, kept in a cookie
src/lib/storage.ts                photos in the bucket, or in .local-photos/ on your machine
src/lib/session.ts                the admin password and session cookie
src/proxy.ts                      refuses POSTs from other sites
src/app/                          the storefront: /, /products/<slug>, /cart, /orders/<token>
src/app/admin/                    the admin area and every Server Action that changes products or orders
src/app/api/queues/orders/        the `orders` queue's consumer
```

- **The cart** is a cookie of product IDs and quantities, so a buyer needs no account. It holds at
  most 20 of one product and never more than is in stock when it is added.
- **Checkout** runs one transaction. Each line takes its items with
  `UPDATE products SET stock = stock - n WHERE id = ? AND stock >= n`. The database runs one writer
  at a time, so when two buyers want the last item, the second update matches no row and that whole
  order is rolled back; the buyer is told which product sold out. Prices come from the database,
  never from the browser, and each order line keeps the name and price it was sold at. Amounts are
  whole cents (or the smallest unit of `CURRENCY`), never floating point.
- **The order page** at `/orders/<token>` is the buyer's receipt. The token is random and is the
  only way in, so the page is kept out of search engines and referrers. It shows the amount, the
  reference to put on the transfer and the deadline, or the pickup details.
- **The hold.** After checkout the app sends `{ orderId }` to the `orders` queue with
  `at: <hold end>`. The platform posts it, signed, to `/api/queues/orders` at that time. If the
  order is still unpaid, it is cancelled and its stock is put back in one transaction; anything
  else acknowledges the message and nothing happens. Marking an order paid is enough to keep it.
- **The admin area.** Orders move from awaiting payment to paid to shipped (or picked up), and can
  be cancelled until they ship, which puts their items back into stock. Each change only applies
  from the state the button expects, so a double click cannot move an order twice. Products have a
  name, a price, a stock count, a description and up to 12 photos; the first photo is the cover.
- **Photos.** The browser scales a photo to at most 2000 pixels on its longer side and sends it as
  JPEG through a Server Action. The server checks the file's first bytes, stores it under a random
  key in the `photos` bucket, and keeps the object's public URL. `next/image` then asks the edge for
  the width each page needs. Deleting a photo moves the object to the bucket's
  [trash](https://docs.gigadrive.de/network/file-storage/trash) for 30 days.
- **Signing in.** The password is compared in constant time, and a wrong one is answered after a
  short delay. The session cookie is named `__Host-shop_admin` over HTTPS and holds the time it was
  issued, signed with a key derived from `ADMIN_PASSWORD`; the server refuses it after seven days.
  Every admin page and every Server Action checks it again. Other apps on `gigadrive.app` count as
  the same site, so `src/proxy.ts` refuses any POST whose `Sec-Fetch-Site` is present and not
  `same-origin`, or whose `Origin` names another host. The only JSON body the app reads is a queue
  delivery, and only after checking the platform's signature on it.
