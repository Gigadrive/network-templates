---
title: Writing pages
nav_order: 3
description: Front matter, code blocks, callouts, tables, labels and links.
---

# Writing pages
{: .no_toc }

Every page is a Markdown file with a short block of settings at the top.
{: .fs-6 .fw-300 }

1. TOC
{:toc}

---

## Front matter

The block between the two `---` lines is front matter. Jekyll only turns a file into a page when it has one, even an empty one.

```yaml
---
title: Writing pages        # shown in the sidebar, the browser tab and search results
nav_order: 3                # position in the sidebar
description: Front matter, code blocks, callouts, tables, labels and links.
---
```

`description` becomes the page's meta description, which search engines and link previews show.

## Headings and the table of contents

Use one `#` heading per page for the title, then `##` and `###` for sections. Each heading gets an anchor link you can copy by hovering it.

To list the sections at the top of a page, add this under the title:

```markdown
1. TOC
{:toc}
```

Add `{: .no_toc }` on the line after a heading to leave it out of that list, as this page does with its title.

## Code blocks

Fence code with three backticks and name the language to get syntax highlighting. Every block gets a copy button in its top right corner.

```js
const response = await fetch('https://api.example.com/v1/tasks', {
  headers: { Authorization: `Bearer ${process.env.EXAMPLE_API_KEY}` },
});
const { data } = await response.json();
console.log(`${data.length} tasks`);
```

Rouge highlights the code at build time, so no highlighting script is sent to the browser. It knows over 200 languages; `bash`, `json`, `yaml`, `ruby`, `python`, `ts` and `diff` cover most docs.

## Callouts

Put a class on the line above a paragraph to turn it into a callout:

```markdown
{: .warning }
Deleting a project also deletes its tasks. This cannot be undone.
```

{: .note }
A note adds context the reader may need.

{: .tip }
A tip is a shortcut or a better way to do something.

{: .important }
Important marks something the reader must do for the steps to work.

{: .warning }
A warning marks something that loses data or cannot be undone.

The four kinds, their titles and their colours are set under `callouts` in `_config.yml`.

## Tables

| Status | Meaning | Retry |
| --- | --- | --- |
| `queued` | Waiting for a worker | No |
| `running` | A worker picked it up | No |
| `failed` | The last attempt failed | Yes |

```markdown
| Status | Meaning | Retry |
| --- | --- | --- |
| `queued` | Waiting for a worker | No |
```

## Labels

Short coloured labels mark a status or an HTTP method:

New
{: .label .label-green }
Beta
{: .label .label-yellow }
Deprecated
{: .label .label-red }

```markdown
Beta
{: .label .label-yellow }
```

## Links between pages

Link to another page by its source file, so a broken link fails the build instead of reaching a reader:

```liquid
{% raw %}[Search]({% link docs/search.md %}){% endraw %}
```

That renders as [Search]({% link docs/search.md %}). Links to other sites are plain Markdown: `[Jekyll](https://jekyllrb.com)`.

## Images

Put images in `assets/images/` and link to them with `relative_url`, which keeps them working if the site moves under a path prefix:

```liquid
{% raw %}![Settings page]({{ '/assets/images/settings.png' | relative_url }}){% endraw %}
```
