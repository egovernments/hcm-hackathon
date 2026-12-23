# Work Plan: layer by layer

**Vansh** writes the code. **Krishnadev** reviews it, tests it for real and learns it. We build one layer
at a time; each layer ends with something that runs and can be checked against
[docs/database.md](docs/database.md), the story of our database.

## Branch and commits

```
main
 └── niramaya        team branch, stays stable
      └── microplan  all microplan work, one layer after another
```

* All layer work is committed straight to `microplan`. There are no per-layer branches and no PRs.
* Every commit title ends with its layer, in the format of [agent_quality.md](agent_quality.md) §7,
  e.g. `feat(upload): store uploaded files and their sheets [L1]`.
  (L0's commits predate this rule; they are the first commits on `microplan`.)
* CI runs on every push to `microplan` (`.github/workflows/microplanner.yml`).

1. Vansh builds a layer in small commits tagged `[L<n>]` and pushes `microplan`.
2. Krishnadev pulls `microplan`, runs the checklist below and reports what he found. Vansh fixes it in
   new commits with the same tag (history is never rewritten).
3. When Krishnadev is happy, the next layer starts.
4. When the core layers (L0–L5) are done, `microplan` goes into `niramaya`.

Seeing one layer:

```bash
git log --oneline --grep "\[L1\]" microplan     # its commits
git show <commit>                               # one commit's change
```

## The layers

| Layer | What gets built | Tables (chapter) | Done when |
|---|---|---|---|
| **L0 Foundation** | Postgres + PostGIS, SQLAlchemy models, Alembic, test database, CI. Templates loaded at startup. Change log and issues from day one | `campaign_template`, `microplan` (1), `issue` (11), `change_log` (12) | `POST /microplans` works and is logged |
| **L1 Upload** | Upload API, file storage, xlsx/csv readers into the database, raw rows saved | `uploaded_file`, `file_sheet` (2), `sheet_row` raw (3) | An upload shows its sheets and raw rows |
| **L2 Mapping** | Header row, AI-first column and value mapping with the code check, confirm API, clean rows, fill-down, skip reasons. First live Claude call | `column_mapping` (4), `value_mapping` (5), `sheet_row` clean | Mapping screen data is right, with the AI on and off |
| **L3 Boundaries** | HCM boundary adapter, `level_map`, top-down and bottom-up matching, suffix stripping, user resolve API | `boundary_match` (6) | All file names resolved |
| **L4 Plan** | Plan tree, three slots and a winner, formulas, recalculation, overrides, rates, transport suggestion, Accept runs an issue's fix | `location` (7), `location_value` (8), `plan_assumption` (9) | Numbers equal the story's tables |
| **L5 Review + output** | Edit an issue's fix, move and add villages and sites, finalise, the 9 integrity checks, package and xlsx export | `integrity_check`, `microplan_output` (13) | End-to-end demo works |
| **L6 Outside data** | Synthetic golden set, WorldPop, comparison issues | `reference_dataset`, `reference_point`, `reference_value` (10) | Planted gaps are all found |
| L7 Buildings (stretch) | The buildings switch and smart suggestions | same as L6 | Suggestions show on the map |
| L8 HCM export (later) | Census and plan-service mapping, HCM auth | — | — |

## What every layer contains

* One Alembic migration with that layer's tables, and nothing beyond them.
* Code in the agreed folders (`services` / `adapters` / `utils` / `core` / `pipeline`).
* Tests whose expected values come from the story (the story is the test spec).
* `scripts/demo_L<n>.py`: runs the layer and prints what Krishnadev compares with the story.
* A short note to Krishnadev: what was built, how to test it, what is deliberately left for later.

## Krishnadev's checklist for every layer

1. CI is green on the latest `microplan` push: format, lint, types, migrations up/down, `alembic check`, tests, build, demos, secret scan, dependency audit.
2. Locally on a clean database: `uv run alembic upgrade head`, then `uv run alembic downgrade -1`, then up again.
3. Run `uv run python scripts/demo_L<n>.py` and compare the output with the chapter's sample tables.
4. Try the edge cases the chapter lists (unknown boundary, deciding an issue twice, a missing column...).
5. Read the code against the chapter (names exactly as in the story) and against [agent_quality.md](agent_quality.md); new security gaps go into [SECURITY.md](SECURITY.md).
6. Report findings (commit and file); the layer is done when everything passes.

## Two things that change in the existing code, gradually

1. **State moves from memory to the database.** The LangGraph pipeline (D14) stays the orchestrator;
   each layer replaces its part of the in-memory state with database reads and writes.
   `app/api/routes/pipeline_legacy.py` keeps the old flow working until L5 deletes it.
2. **Names follow the story.** `Entity` → `location`, `FieldValue` → `location_value`,
   `Event` → `change_log`, `profile` → `campaign_template`. Each layer renames only what it touches.

[CONTRACT.md](CONTRACT.md) describes the old two-owner hand-off. As the layers land, the database
tables replace that hand-off: since L3 the hand-off is `sheet_row`, `value_mapping` and `boundary_match`, and L4 builds the plan from them.
