# Tasks: long work, with a list you can come back to

Contract, version 1.2, 2026-12-22 (new: delete, "Still working", and 280 seconds). Owner: storage (`platform/storage`). The bridge owner builds the button and panel in Superset; v1 may use the same address.

**Address:** `http://127.0.0.1:8542`. JSON in and out. Health: `GET /health`.

## Who is asking

Every call needs a signed-in person, in one of two ways:

- **From a server:** `Authorization: Bearer <the person's Keycloak token>`, with both `storage` and `bridge` among its audiences. Every call works this way. Tokens from the app, share, bridge, writer and Superset have both.
- **From a browser:** the sign-in cookie of `http://127.0.0.1:8528`, with `credentials: "include"`. This can **list, watch, open, cancel and delete, but never make or retry** (`403 server_only`). Allowed pages: 8517, 8518, 8521. On `401`, open `error.signIn` in a small window; it says when it can be closed. People already signed in to Keycloak don't type anything.

A cookie call that changes something must come from one of those three pages: without its `Origin` header it gets `403 other_page`.

There are no demo roles here. Nobody can name another person.

## Calls

| Call | What it does |
|---|---|
| `POST /tasks` | Makes a task. `202` with the task, at once. From a server only |
| `GET /tasks` | `{ tasks: [...] }`: only my own, newest first |
| `GET /tasks/:id` | One task. Somebody else's gives `404`, the same as one that doesn't exist |
| `POST /tasks/:id/cancel` | Stops it, waiting or working |
| `POST /tasks/:id/retry` | Try again: same id, with the sign-in sent now. From a server only. For failed, cancelled and expired |
| `POST /tasks/:id/delete` | Deletes a task that has ended: the file and its details, at once and for good. Answer `{ "deleted": id }`. Its owner only. A task still waiting or working gives `not_now`: cancel it first |
| `GET /tasks/:id/file` | Checks who is asking and what they may see today, then sends the browser to the file |
| `GET /tasks/events` | Live updates (SSE): first `event: tasks` with the list, then `event: task` for each change, and `event: deleted` with `{ "id": … }`: take it off the list. `event: signed_out` means sign in again. If it drops, ask `GET /tasks` every 3 seconds |

```json
POST /tasks
{ "kind": "report", "format": "pdf", "title": "SMC weekly review",
  "source": { "system": "superset", "title": "SMC overview", "url": "http://127.0.0.1:8517/superset/dashboard/12/" },
  "draft": "<the 40-character draft id>",
  "once": "a-random-text" }
```

- `format`: `pdf`, `docx`, `xlsx` or `pptx`.
- Send `draft` (a bridge draft's id; it must be this person's) or `spec` (a report as in `REPORT-SPEC.md`). With both, `spec` is the person's edited version of that draft.
- `source` is only for showing where it came from. Its `url` must be on one of our own addresses.
- `once` is optional. The same text from the same person gives the same task, so a double click makes one file.

## A task

```json
{ "id": "…", "kind": "report", "format": "pdf", "title": "SMC weekly review", "source": { … },
  "state": "working", "step": "Getting the figures and drawing the pages", "progress": null,
  "created": "…", "started": "…", "finished": null, "expires": null,
  "file": null, "error": null, "can": { "cancel": true, "retry": false, "open": false, "delete": false } }
```

| `state` | Meaning |
|---|---|
| `waiting` | In line. `step` says "Waiting for a free place" |
| `working` | `step` is "Checking your sign-in", "Getting the figures and drawing the pages" or "Saving the file". After 45 seconds: "Still working. A big report can take up to 5 minutes" |
| `ready` | `file: { name, bytes, url }`. `url` is the full address of `/tasks/:id/file` |
| `failed` | `error: { code, message }`. The message says what to do; show it as it is |
| `cancelled` | The person stopped it |
| `expired` | The file has been deleted. Try again makes a new one |

- **Show buttons from `can`**, not from `state`.
- `progress` is `null` unless we have a real number. Show the step, not a made-up bar.
- Getting the figures and drawing are one step, because the renderer does both in one call and doesn't say where it is. If it starts to, there will be two.
- Codes: `sign_in_again`, `wrong_sign_in`, `interrupted`, `no_access`, `bad_report`, `too_big`, `too_slow`, `busy`, `renderer_not_safe`, `renderer_down`, `failed`. A refused call gives `{ "error": { "code", "message" } }`, with `sign_in`, `server_only`, `other_page`, `wrong_sign_in`, `no_access`, `no_task`, `not_ready`, `not_now`, `expired`, `too_many` or `bad_request`.

## Rules

- **Rights:** the file holds what the person could see when it was made. The renderer is called with that person's own token.
- **The token stays in memory**, never on disk. If it runs out before the work starts, the task fails with "Sign in again, then press Try again." It never runs with other rights.
- **The address can be shared, the file can't.** `/tasks/:id/file` opens only for its owner, and only if they may still see everything they could when it was made. The storage link behind it works for 60 seconds and is never in any JSON. A browser does see it for a moment while it is sent there.
- **Files are deleted after 7 days** (`time_limits.task_file_days` in the policy, once access has added it).
- **A person can delete a file sooner.** It still counts towards the 40 a day. A link opened in the last minute stops working too.
- **A file may take up to 280 seconds.** After that the task fails with `too_slow`.
- **Partners** can make files of their own reports in the app, as partner versions. They can't make files from Superset: anything with a `draft`, or with `source.system` "superset", is refused.
- **Limits:** 2 tasks run at a time, for everybody together. One person can have 5 unfinished tasks and make 40 a day; more gives `429` with a message.
- **After a restart** no task hangs. Tokens are gone from memory, so unfinished tasks become `failed` with `sign_in_again` or `interrupted`, and Try again works.
- **Schedules** stay with the share service.
- Later kinds: `dataset` (big Parquet exports) and `wording`. Ignore kinds you don't know.

