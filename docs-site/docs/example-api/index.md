---
title: Example API
nav_order: 8
description: A sample API reference that shows how product documentation looks on this site.
---

# Example API
{: .no_toc }

Projects and tasks over HTTP, with JSON in and JSON out.
{: .fs-6 .fw-300 }

{: .note }
This API is made up, so the site has a product section to show. `api.example.com` is a reserved example domain and the requests here reach no real service. Replace the section with your own, or delete `docs/example-api/`.

## Base URL

```text
https://api.example.com/v1
```

Every request and response body is JSON, sent with `Content-Type: application/json`. Timestamps are ISO 8601 in UTC, and IDs are strings with a prefix that names their type, such as `prj_` for a project and `tsk_` for a task.

## A first request

List the projects your key can see:

```bash
curl https://api.example.com/v1/projects \
  -H "Authorization: Bearer $EXAMPLE_API_KEY"
```

```json
{
  "data": [
    {
      "id": "prj_8f2kq1",
      "name": "Website relaunch",
      "task_count": 14,
      "created_at": "2026-10-02T09:14:00Z"
    }
  ],
  "next_cursor": null
}
```

## Pagination

List endpoints return up to `limit` items, 20 by default and 100 at most. When there are more, `next_cursor` holds a value to pass as `cursor` on the next request. It is `null` on the last page.

```bash
curl "https://api.example.com/v1/projects/prj_8f2kq1/tasks?limit=50&cursor=c_19ab" \
  -H "Authorization: Bearer $EXAMPLE_API_KEY"
```

## Rate limits

Each key can make 600 requests per minute. Every response carries the remaining budget:

| Header | Meaning |
| --- | --- |
| `X-RateLimit-Limit` | Requests allowed per minute |
| `X-RateLimit-Remaining` | Requests left in the current minute |
| `X-RateLimit-Reset` | Seconds until the budget refills |

A request over the limit gets `429 Too Many Requests`. See [Errors]({% link docs/example-api/errors.md %}).
