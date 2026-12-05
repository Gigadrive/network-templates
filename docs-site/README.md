# Docs Site

A documentation site written in Markdown, built with Jekyll and the Just the Docs theme, with a sidebar, search and a light and dark theme.

![A page of the Example API reference, with the sidebar on the left and code samples on the right](screenshot.png)

## What it shows off

- [Jekyll on Gigadrive Network](https://docs.gigadrive.de/network/frameworks/jekyll): the platform detects Jekyll from `Gemfile.lock`, builds the site with the Ruby version in `.ruby-version`, and publishes `_site/` to the edge.
- [Static assets](https://docs.gigadrive.de/network/cdn-and-edge/static-assets) served from the CDN, with no Function in the deployment.
- [Caching](https://docs.gigadrive.de/network/cdn-and-edge/caching): each deployment's own URL is cached for a year, and the production and branch URLs are revalidated, with nothing to configure.
- [Preview deployments](https://docs.gigadrive.de/network/deployments/preview-deployments): every branch gets its own URL and production only moves when `main` (or `master`) does.

The site's own pages explain how to write, organise, search and deploy it, so the first thing you deploy is also the manual for it. An Example API section shows what a product reference looks like.

## Deploy

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/docs-site
bundle install
bundle exec jekyll build
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the first run, and deploys it to the Preview environment. To run it in Production on your own domain, put the template's directory in a repository of your own and import it in the console (Import from Git): pushes to `main` then deploy to Production and other branches to Preview.

The local `jekyll build` is only there because the CLI looks for the built `_site/` folder before it uploads. The folder is listed in `.gitignore`, so it is not uploaded, and the platform builds the site again from source with `bundle install` and `bundle exec jekyll build`. A deploy from Git skips this step. Without Ruby installed, build it with Docker instead:

```bash
docker run --rm -v "$PWD":/site -w /site ruby:3.4 sh -c "bundle install && bundle exec jekyll build"
```

Once you know the site's address, set `url` in `_config.yml`, so links in search results and social
previews are absolute.

## Environment variables

None. The site is static and reads no variables at build or run time.

## Run it locally

Requires Ruby 3.4 or newer and Bundler (tested on 3.4 and 4.0). `.ruby-version` pins 3.4.13 for the
platform's build, so a version manager such as rbenv, asdf or mise asks for that exact version
unless you change the file.

```bash
bundle install
bundle exec jekyll serve --livereload
```

Open <http://localhost:4000>. Pages rebuild when you save them. With Docker instead of a local Ruby:

```bash
docker run --rm -it -p 4000:4000 -v "$PWD":/site -w /site ruby:3.4 sh -c "bundle install && bundle exec jekyll serve --host 0.0.0.0"
```

## How it works

```text
_config.yml                 site title, search, callouts, header links, Sass settings
index.md                    home page
docs/*.md                   the guide: getting started, writing pages, navigation, search, deploying, previews
docs/example-api/           a sample API reference, nested under one sidebar section
_includes/head_custom.html  applies the saved or system colour scheme before the page paints
_includes/header_custom.html  the light and dark switch next to search
_includes/footer_custom.html  the footer line
_sass/custom/               the accent colour and the switch's styles
Gemfile, Gemfile.lock       Jekyll 4.4 and Just the Docs 0.12, pinned
.ruby-version               the Ruby version for your machine and for the build
```

Jekyll renders every Markdown page through the Just the Docs layout into `_site/`, one `index.html` per page (`permalink: pretty`), plus a search index at `/assets/js/search-data.json`. The sidebar is built from each page's `title`, `parent` and `nav_order`. In the browser, the theme's script loads the search index and answers queries with Lunr, so search needs no server. On Gigadrive Network the whole `_site/` folder is published to the edge and every request is a file from the CDN.
