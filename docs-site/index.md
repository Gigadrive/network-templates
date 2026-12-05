---
title: Home
layout: home
nav_order: 1
description: Documentation for your project, written in Markdown and served as static files.
permalink: /
---

# Project Docs
{: .fs-9 }

A documentation site you write in Markdown. Jekyll turns it into plain HTML, and Gigadrive Network serves it from the CDN with nothing running on a server.
{: .fs-6 .fw-300 }

[Get started]({% link docs/getting-started.md %}){: .btn .btn-primary .fs-5 .mb-4 .mb-md-0 .mr-2 }
[Deploy it]({% link docs/deploying.md %}){: .btn .fs-5 .mb-4 .mb-md-0 }

---

## What is in here

The pages on this site are the instructions for the site itself. Read them once, then replace them with your own documentation.

| Page | What it covers |
| --- | --- |
| [Getting started]({% link docs/getting-started.md %}) | Running the site on your machine and the files that matter |
| [Writing pages]({% link docs/writing-pages.md %}) | Front matter, code blocks, callouts, tables and links |
| [Navigation and ordering]({% link docs/navigation.md %}) | How the sidebar is built and how to nest pages |
| [Search]({% link docs/search.md %}) | How search works without a server, and how to tune it |
| [Deploying with Gigadrive Network]({% link docs/deploying.md %}) | What the platform builds and how the pages are cached |
| [Preview branches]({% link docs/preview-branches.md %}) | Reviewing a change on its own URL before it goes live |
| [Example API]({% link docs/example-api/index.md %}) | A sample API reference, to show what real product docs look like |

## Why a static site

Every page is built once, when you deploy. A visitor gets a file from the CDN, so there is no server to keep running and nothing to patch. No Function runs for a page view, so the site uses edge requests and data transfer but no compute. Search runs in the visitor's browser against an index the build writes next to the pages.

{: .tip }
Start with `_config.yml`: the site title, the description and the links in the top right corner all live there.
