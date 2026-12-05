---
title: Tasks
parent: Example API
nav_order: 3
description: Create, list, update and delete the tasks in a project.
---

# Tasks
{: .no_toc }

A task belongs to one project and is either open or done.
{: .fs-6 .fw-300 }

1. TOC
{:toc}

---

## The task object

| Field | Type | Description |
| --- | --- | --- |
| `id` | string | Starts with `tsk_` |
| `project_id` | string | The project the task belongs to |
| `title` | string | 1 to 200 characters |
| `status` | string | `open` or `done` |
| `due_on` | string or null | A date, `YYYY-MM-DD` |
| `created_at` | string | ISO 8601 timestamp |
| `completed_at` | string or null | Set when `status` becomes `done` |

## List tasks

<span class="label label-green">GET</span> `/v1/projects/{project_id}/tasks`

| Query parameter | Description |
| --- | --- |
| `status` | `open` or `done`. Both when left out |
| `limit`, `cursor` | See [Pagination]({% link docs/example-api/index.md %}#pagination) |

```bash
curl "https://api.example.com/v1/projects/prj_8f2kq1/tasks?status=open" \
  -H "Authorization: Bearer $EXAMPLE_API_KEY"
```

```json
{
  "data": [
    {
      "id": "tsk_q81m4c",
      "project_id": "prj_8f2kq1",
      "title": "Write the pricing page copy",
      "status": "open",
      "due_on": "2026-12-12",
      "created_at": "2026-11-28T10:40:00Z",
      "completed_at": null
    }
  ],
  "next_cursor": null
}
```

## Create a task

<span class="label label-blue">POST</span> `/v1/projects/{project_id}/tasks`

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `title` | string | Yes | 1 to 200 characters, trimmed |
| `due_on` | string | No | A date, `YYYY-MM-DD` |

```bash
curl -X POST https://api.example.com/v1/projects/prj_8f2kq1/tasks \
  -H "Authorization: Bearer $EXAMPLE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "title": "Review the launch checklist", "due_on": "2026-12-15" }'
```

Returns `201 Created` with the task.

## Update a task

<span class="label label-yellow">PATCH</span> `/v1/tasks/{id}`

Send only the fields to change. Setting `status` to `done` fills in `completed_at`; setting it back to `open` clears it.

```bash
curl -X PATCH https://api.example.com/v1/tasks/tsk_q81m4c \
  -H "Authorization: Bearer $EXAMPLE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "status": "done" }'
```

## Delete a task

<span class="label label-red">DELETE</span> `/v1/tasks/{id}`

Returns `204 No Content`. Deleting a task that is already gone returns `404`.
