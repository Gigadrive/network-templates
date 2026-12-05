---
title: Errors
parent: Example API
nav_order: 4
description: The error format and the codes the Example API returns.
---

# Errors
{: .no_toc }

Every error has the same shape, so one handler covers them all.
{: .fs-6 .fw-300 }

## Format

```json
{
  "error": {
    "code": "invalid_name",
    "message": "name must be between 1 and 80 characters",
    "request_id": "req_5Jt2wq"
  }
}
```

Branch on `code`, which never changes. `message` is for people and may be reworded. Include `request_id` when you contact support.

## Codes

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `invalid_json` | The body is not valid JSON |
| 401 | `invalid_key` | The key is missing, malformed or deleted |
| 403 | `missing_scope` | The key lacks the scope the endpoint needs |
| 404 | `not_found` | No resource with that ID is visible to the key |
| 422 | `invalid_name`, `invalid_title`, `invalid_date` | A field failed validation |
| 429 | `rate_limited` | Over 600 requests in the current minute |
| 500 | `internal_error` | Something failed on our side. Retry with backoff |

## Retrying

Retry `429` and `5xx` responses, waiting longer each time. For `429`, wait for the number of seconds in `X-RateLimit-Reset`. Do not retry other `4xx` responses: the same request fails the same way.
