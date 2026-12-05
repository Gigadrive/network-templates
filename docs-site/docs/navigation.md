---
title: Navigation and ordering
nav_order: 4
description: How the sidebar is built from your pages, and how to nest and order them.
---

# Navigation and ordering
{: .no_toc }

The sidebar is built from the front matter of your pages. There is no separate menu file to keep in sync.
{: .fs-6 .fw-300 }

1. TOC
{:toc}

---

## Order

Pages with a `nav_order` come first, lowest number at the top. Pages without one follow, sorted by title. Use whole numbers with gaps when you expect to add pages later:

```yaml
nav_order: 10
```

## Sections

A page becomes a section when other pages name it as their `parent`. The parent is matched by `title`, so spell it exactly as the parent page does.

```yaml
---
title: Example API
nav_order: 8
---
```

```yaml
---
title: Tasks
parent: Example API
nav_order: 3
---
```

The [Example API]({% link docs/example-api/index.md %}) section on this site is built this way. A section page lists its children at the bottom automatically.

Keep the files of a section in a folder of the same name, such as `docs/example-api/`. Jekyll does not need it, but the folder becomes the URL, `/docs/example-api/tasks/`, and the project stays easy to read.

## Three levels deep

A page under a child page names its parent, and its `grand_parent` when another page shares the parent's title:

```yaml
---
title: Create a task
parent: Tasks
grand_parent: Example API
---
```

## Hide a page from the sidebar

```yaml
nav_exclude: true
```

The page is still built and still found by search. Add `search_exclude: true` as well to leave it out of search.

## Links in the header

The links in the top right corner come from `aux_links` in `_config.yml`:

```yaml
aux_links:
  Changelog: https://github.com/your-org/your-project/releases
  Status: https://status.example.com
aux_links_new_tab: true
```
