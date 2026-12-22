# Platform parts

`docs/ARCHITECTURE.md` has the design and ports. This page lists who depends on the access policy.

## Services that read the access policy

They all read `platform/access/policy.yaml` through `platform/access/lib/policy.mjs`. If it can't be read, each one refuses everyone; none falls back to open.

| Service | Port | Reads the policy again | Reads the library again |
|---|---|---|---|
| Share service | 8515 | when the file changes | only at a restart of `hack-share` |
| Chat trial | 8519 | when the file changes | only at a restart of `hack-chat-trial` (its owner is changing this) |
| Superset bridge | 8521 | when the file changes | only at a restart |
| ClickHouse sign-in | behind 8524 | when the file changes | starts itself again |
| SQL page | 8525 | when the file changes | starts itself again |
| Access console | 8526 | at every request | publishing restarts it |
| Files service | 8528 | when the file changes | starts itself again |

`platform/storage/export.mjs` reads it at each run. Superset (8517) and lenspack (8510) don't read it: they hold compiled copies, made by `./access apply`.

**If you start reading the policy**, add your service to `platform/access/readers.json`, with an address that only answers when the policy can be read, and to this table.

**Is everything still working?** `platform/access/access check` asks each of them with a real sign-in, and compares every tool with the policy.

