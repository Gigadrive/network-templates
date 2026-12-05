---
title: Projects
parent: Example API
nav_order: 2
description: Create, list, read and delete projects.
---

# Projects
{: .no_toc }

A project groups tasks. Deleting a project deletes its tasks.
{: .fs-6 .fw-300 }

1. TOC
{:toc}

---

## The project object

| Field | Type | Description |
| --- | --- | --- |
| `id` | string | Starts with `prj_` |
| `name` | string | 1 to 80 characters |
| `task_count` | integer | Open and closed tasks in the project |
| `created_at` | string | ISO 8601 timestamp |

## List projects

<span class="label label-green">GET</span> `/v1/projects`

Returns the projects the key can see, newest first. Takes `limit` and `cursor`, as described under [Pagination]({% link docs/example-api/index.md %}#pagination).

```bash
curl "https://api.example.com/v1/projects?limit=20" \
  -H "Authorization: Bearer $EXAMPLE_API_KEY"
```

## Create a project

<span class="label label-blue">POST</span> `/v1/projects`

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | string | Yes | 1 to 80 characters, trimmed |

```bash
curl -X POST https://api.example.com/v1/projects \
  -H "Authorization: Bearer $EXAMPLE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "name": "Mobile app beta" }'
```

Returns `201 Created` with the new project:

```json
{
  "id": "prj_3hd9xa",
  "name": "Mobile app beta",
  "task_count": 0,
  "created_at": "2026-12-04T15:02:11Z"
}
```

A name that is empty or longer than 80 characters returns `422` with the code `invalid_name`.

## Get a project

<span class="label label-green">GET</span> `/v1/projects/{id}`

```bash
curl https://api.example.com/v1/projects/prj_3hd9xa \
  -H "Authorization: Bearer $EXAMPLE_API_KEY"
```

An unknown ID returns `404` with the code `not_found`.

## Delete a project

<span class="label label-red">DELETE</span> `/v1/projects/{id}`

```bash
curl -X DELETE https://api.example.com/v1/projects/prj_3hd9xa \
  -H "Authorization: Bearer $EXAMPLE_API_KEY"
```

Returns `204 No Content`.

{: .warning }
Deleting a project also deletes every task in it. This cannot be undone.
