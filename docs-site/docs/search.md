---
title: Search
nav_order: 5
description: How search works without a server, and the settings that tune it.
---

# Search
{: .no_toc }

Search runs entirely in the reader's browser. Nothing is sent to a server when someone types a query.
{: .fs-6 .fw-300 }

1. TOC
{:toc}

---

## How it works

When the site is built, the theme writes every page's title, headings and text to one file, `/assets/js/search-data.json`. When a page loads, the browser fetches that file and builds an index from it with [Lunr](https://lunrjs.com). Every query is answered from that index in memory, so results appear as the reader types.

Because the index is a static file built with the pages, it is always in step with the deployment that serves it. A preview deployment searches its own pages, not production's.

Press <kbd>Ctrl</kbd> + <kbd>K</kbd>, or <kbd>⌘</kbd> + <kbd>K</kbd> on a Mac, to jump to the search box from anywhere.

## Settings

Search is configured under `search` in `_config.yml`:

```yaml
search_enabled: true
search:
  heading_level: 3          # index sections down to ### headings
  previews: 3               # matching snippets shown per result
  preview_words_before: 4
  preview_words_after: 8
  tokenizer_separator: /[\s/]+/
  rel_url: true             # show each result's path under its title
  button: false             # floating search button on small screens
  focus_shortcut_key: k     # Ctrl/⌘ + K focuses the search box
```

With `heading_level: 3`, a result can point at a `###` section inside a page rather than the top of the page, which matters most on long reference pages.

## Leave a page out

Add this to a page's front matter:

```yaml
search_exclude: true
```

## Size

The index holds the text of every page, so it grows with your content. For a site with thousands of long pages, a hosted search service is the better fit.
