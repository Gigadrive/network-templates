---
title: Authentication
parent: Example API
nav_order: 1
description: Authenticate requests to the Example API with a bearer token.
---

# Authentication
{: .no_toc }

Every request carries an API key as a bearer token.
{: .fs-6 .fw-300 }

1. TOC
{:toc}

---

## Create a key

Keys are created under **Settings**, **API keys**. A key is shown once, when you create it, so store it in your secret manager straight away. Keys start with `ex_live_` for production data and `ex_test_` for the test environment.

## Send the key

Put the key in the `Authorization` header:

```bash
curl https://api.example.com/v1/projects \
  -H "Authorization: Bearer $EXAMPLE_API_KEY"
```

The same request from JavaScript:

```js
const response = await fetch('https://api.example.com/v1/projects', {
  headers: { Authorization: `Bearer ${process.env.EXAMPLE_API_KEY}` },
});

if (!response.ok) {
  const { error } = await response.json();
  throw new Error(`${error.code}: ${error.message}`);
}

const { data: projects } = await response.json();
```

{: .warning }
Never put a key in code that runs in the browser. Anyone who opens the page can read it and act as you.

## Scopes

A key has one or more scopes, chosen when it is created:

| Scope | Allows |
| --- | --- |
| `projects:read` | Listing and reading projects |
| `projects:write` | Creating, renaming and deleting projects |
| `tasks:read` | Listing and reading tasks |
| `tasks:write` | Creating, updating and deleting tasks |

A request outside the key's scopes gets `403 Forbidden` with the code `missing_scope`.

## Rotate a key

Create the new key, deploy it everywhere the old one is used, then delete the old key. Both work at the same time, so there is no gap.
