# Photo portfolio

A photographer's portfolio in Next.js, where every photo is resized and re-encoded at the edge for the screen that asks for it.

![The home page: three series, each shown by a cover photo with its place, years and number of photos](screenshot.png)

## What it shows off

- [Image optimization](https://docs.gigadrive.de/network/cdn-and-edge/image-optimization): every
  `next/image` on the site is answered by the edge under `/_gigadrive/image/...`, resized to a width
  the page asks for and sent as AVIF or WebP, whichever the browser accepts. The `images` block in
  `next.config.ts` is the policy: widths, qualities and formats it does not list are refused with 400.
- [Static assets](https://docs.gigadrive.de/network/cdn-and-edge/static-assets): the full-size photos
  are imported, so the build gives each a content-hashed URL under `/_next/static/media/` and the CDN
  serves them without running a Function.
- [Next.js](https://docs.gigadrive.de/network/frameworks/nextjs): no `gigadrive.yaml`, no
  environment variables. The build adapter injects the image loader and turns `next.config.ts` into
  the image policy.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/photo-portfolio
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. To run it in Production on your own domain,
put this directory in a repository of your own and import it in the console (Import from Git):
pushes to `main` then deploy to Production and other branches to Preview.

Nothing has to be created after the first deploy.

## Environment variables

The app reads none.

## Run it locally

```bash
pnpm install
pnpm dev
```

Open <http://localhost:3000>. Locally, Next.js resizes the images itself under `/_next/image`; on
Gigadrive Network the same `<Image>` tags point at the edge instead. `pnpm build && pnpm start` runs
the production build.

## Make it yours

- **Your photos.** Put the files in `photos/` and describe each one in `src/data/photos.ts`: title,
  caption, alt text, location, camera settings and credit. The types in that file say what each
  field holds. A series needs at least one photo, and its `cover` names the photo on the home page.
- **Your name and words.** `src/data/site.ts` holds the site name, the home page line, the about
  text and the contact address.
- **Your licence.** The sample photos are CC0. If yours are not, set each photo's `credit.licence`
  in `src/data/photos.ts` to what applies (such as `All rights reserved`) and rewrite `creditsNote`
  in `src/data/site.ts`, the sentence above the credit list on the about page.
- **Your image policy.** Change `images` in `next.config.ts`. Keep it there rather than in a
  `gigadrive.yaml`, so the policy Next.js uses locally is the one the edge enforces.

Keep each original at about 2000 pixels on its longer side and around 500 KB. The largest width in
the policy is 2000, so a bigger file only makes the repository and every resize heavier. Replacing a
photo gives it a new hashed URL, so there is no image cache to purge.

## How it works

```text
next.config.ts                     the image policy: widths, qualities, formats, cache lifetime
photos/                            the full-size JPEGs (credits in CREDITS.md)
src/data/photos.ts                 every series and photo, with captions and EXIF details, typed
src/data/site.ts                   site name, about text, credits note and contact address
src/app/page.tsx                   home: one card per series
src/app/series/[series]/page.tsx   a series as a justified grid
src/app/series/[series]/[photo]/   one photo with its caption, details, credit and previous/next
src/components/photo-keys.tsx      arrow keys and Esc on the photo page
src/app/about/page.tsx             about, contact and the credit list
```

Every page is prerendered at build time, and an unknown series or photo returns 404. A page asks for
each photo through `next/image` with a `sizes` hint, so the browser picks one width from the policy
for its screen and pixel density:

1. The browser requests `/_gigadrive/image/<source>/<file>?width=828&quality=70`.
2. If it accepts AVIF, the edge redirects it to the same URL with `&format=avif`. Otherwise it
   answers directly in WebP if the browser accepts it, and in JPEG if not.
3. The edge reads the original from the deployment's assets, resizes and re-encodes it, and the CDN
   keeps the result, one entry per width, quality and format.

A width, quality or format outside the policy gets a `400` with a code such as `IMAGE_WIDTH_INVALID`,
so nobody can use the endpoint to produce sizes the site never asks for.
