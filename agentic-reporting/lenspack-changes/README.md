# Our changes to lenspack

The app and the services in this folder ask [lenspack](https://github.com/theflywheel/lenspack) for their figures. They need a few things that its public version doesn't have. Those are here, as patches against its commit `6a63153`.

They are ours, not part of lenspack: its maintainers haven't reviewed them.

## Apply them

You need git, Node 24 and pnpm 9.

```bash
lenspack-changes/apply.sh        # fetches lenspack into ../lenspack, beside app/, and applies the patches
cd lenspack && pnpm install --frozen-lockfile && pnpm build
```

## What they do

| Patch | What it adds |
|---|---|
| `0001-catalogue` | The catalogue says what each kind of data is, how they relate, and which groupings work |
| `0002-compare-groups` | A breakdown can end with `peers`: which groups stand out from the others |
| `0003-several-queries` | `POST /api/<pack>/query`: up to 40 queries in one request. Every page of the app uses it |
| `0004-locations-in-rules` | An access rule can allow or refuse locations. Our policy relies on it |
| `0005-acronyms-in-notes` | Notes keep an acronym as it is written |
| `0006-mark-changed-files` | One line at the top of every file we changed or added. No code |
| `0007-clickhouse-empty-last` | On ClickHouse, empty values sort last, and a question is asked once more after a dropped connection |
| `0008-clickhouse-example-snapshots` | The saved queries of lenspack's examples, as `0007` now writes them. Tests only |
| `0009-turn-number-on-statements` | A request can carry the number of a chat's question (`x-turn`); its ClickHouse statements then carry it as `log_comment` |

Each patch has its own tests and documentation. In lenspack's folder, `pnpm test` runs them with all of lenspack's own.

Without the patches, lenspack builds and answers single queries on our made-up data, but no page of the app shows a figure.

The assistant behind "Ask AI" is a further change to lenspack. It isn't here.

## Licence of lenspack

Lenspack is under the Apache License 2.0; `LICENSE-lenspack` is its licence text. The patches contain parts of its files. As the licence asks, `0006`, `0007` and `0009` mark each file that we changed. The six files in `0008` hold only saved queries that are compared word for word, so they carry no mark: we changed them, all in `examples/test/golden/`.
