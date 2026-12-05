---
title: Deploying with Gigadrive Network
nav_order: 6
description: What Gigadrive Network builds from this project, what it serves, and how the pages are cached.
---

# Deploying with Gigadrive Network
{: .no_toc }

The site deploys with no configuration file. Gigadrive Network recognises Jekyll, builds it once, and serves the output as static files.
{: .fs-6 .fw-300 }

1. TOC
{:toc}

---

## Deploy from your machine

```bash
bundle exec jekyll build
npx gigadrive login
npx gigadrive deploy
```

The first `deploy` creates an application named after the folder, links the folder to it in `.gigadrive/`, and deploys to the Preview environment. The command streams the build and prints the URL when the site is live. Later runs deploy to the same application.

{: .note }
The CLI checks that the project has something to publish before it uploads anything, and for a Jekyll site it looks for `_site/`. Build the site once locally so that folder exists. It is not uploaded: the CLI skips everything in `.gitignore`, and the platform builds the site again from source. A deploy from Git needs no local build.

## Deploy from Git

To run the site in Production, push this project to a repository of your own and import it in the [console](https://console.gigadrive.de) with **Import from Git**. Every push then deploys on its own: `main` goes to Production and every other branch to Preview. [Preview branches]({% link docs/preview-branches.md %}) covers the second part.

## What the build does

1. It finds `jekyll` in `Gemfile.lock` and treats the project as a Jekyll site.
2. It picks the Ruby version from `.ruby-version`. A project that names none builds on Ruby 3.4.
3. It runs `bundle install`, which installs the exact gem versions in `Gemfile.lock`.
4. It runs `bundle exec jekyll build` with `JEKYLL_ENV=production`.
5. It publishes every file in `_site/` to the edge.

No Ruby runs once the site is published, and there is no Function in the deployment. Every request is answered by the CDN from the files the build wrote.

{: .important }
Commit `Gemfile.lock`. Without it, the build resolves the newest gems that match the `Gemfile`, which can differ from what you tested.

## How pages are served

A page at `docs/search.md` is written to `_site/docs/search/index.html`, because `_config.yml` sets `permalink: pretty`. The edge answers both `/docs/search` and `/docs/search/` with that file.

A path with no file behind it returns the platform's 404 page.

## Caching

The platform sets `cache-control` on every file it serves for the site, depending on the address it is requested from:

| Address | `cache-control` |
| --- | --- |
| The deployment's own URL, `<name>-<id>.gigadrive.app` | `public, max-age=31536000, immutable` |
| The production URL, a branch URL or a custom domain | `public, max-age=0, s-maxage=300, must-revalidate` |

A deployment's own URL never changes what it serves, so browsers keep its files for a year. The production and branch URLs move to each new deployment, so browsers check back on every visit and the CDN keeps a copy for at most five minutes. When a deployment is promoted, the CDN is purged for every URL that moves, so readers see the new pages straight away.

There is nothing to configure. [Caching](https://docs.gigadrive.de/network/cdn-and-edge/caching) in the Gigadrive Network docs has the full rules.

## A custom domain

Add your domain under the application's **Domains** settings in the console and publish the DNS records it shows. The site needs no change, because its links name paths and never a hostname. Set `url` in `_config.yml` to the domain so the canonical links in each page's head point at it.
