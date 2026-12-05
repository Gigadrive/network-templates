---
title: Getting started
nav_order: 2
description: Run the site on your machine and find your way around the project.
---

# Getting started
{: .no_toc }

Run the site locally, change its name, and add your first page.
{: .fs-6 .fw-300 }

1. TOC
{:toc}

---

## Requirements

- Ruby 3.4. The version is pinned in `.ruby-version`, which version managers such as rbenv, asdf and mise read.
- Bundler, which ships with Ruby.

Gigadrive Network reads the same `.ruby-version` when it builds the site, so your machine and the build use the same Ruby.

## Run it locally

Install the gems listed in `Gemfile.lock`, then start the development server:

```bash
bundle install
bundle exec jekyll serve --livereload
```

Open [http://localhost:4000](http://localhost:4000). Jekyll rebuilds a page when you save it, and `--livereload` refreshes the browser for you.

{: .note }
If you have no Ruby installed, Docker works too. The command below mounts the project into the official Ruby image and serves it on port 4000:
`docker run --rm -it -p 4000:4000 -v "$PWD":/site -w /site ruby:3.4 sh -c "bundle install && bundle exec jekyll serve --host 0.0.0.0"`

## The files that matter

| Path | What it is |
| --- | --- |
| `_config.yml` | Site title, description, search settings, callouts and the header links |
| `index.md` | The home page |
| `docs/` | Every other page. Folders become sections in the sidebar |
| `_includes/` | Small HTML pieces the theme lets you override, such as the footer and the theme switch |
| `_sass/custom/` | Your colours and extra styles |
| `Gemfile`, `Gemfile.lock` | Jekyll and the Just the Docs theme, pinned to exact versions |

Jekyll writes the finished site to `_site/`. That folder is build output: it is ignored by Git and rebuilt on every deployment.

## Make it yours

1. Open `_config.yml` and change `title` and `description`.
2. Change the accent colour in `_sass/custom/setup.scss`.
3. Replace the pages in `docs/` with your own, or keep them as a reference until you no longer need them.

## Add a page

Create `docs/installation.md`:

```markdown
---
title: Installation
nav_order: 3
---

# Installation

Install the command-line tool with your package manager.
```

Save it and the page appears in the sidebar. Its `nav_order` decides where, and pages with the same number are sorted by title. [Writing pages]({% link docs/writing-pages.md %}) covers what you can put in it, and [Navigation and ordering]({% link docs/navigation.md %}) covers where it shows up.
