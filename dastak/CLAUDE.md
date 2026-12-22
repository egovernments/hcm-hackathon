# Dastak: rules for every Claude Code session

Dastak is the hands-free SMC field-capture service in this folder. The repo
`egovernments/hcm-hackathon` is shared by every hackathon team, so stay inside
`dastak/` and on Dastak's branches.

## How the work is scored

Every change you make must keep all seven of these green. If a task would break
one, stop and say so.

| Criterion | Points | What it means here |
| --- | --- | --- |
| Code quality | 20 | Tests sit next to the code they test. The linter is configured and passes (`npm run lint`). |
| Builds | 15 | CI runs on every push and PR to `dastak` and passes: lint, typecheck, all tests. |
| Security and privacy | 20 | No credentials in git, ever. Synthetic data only. Static analysis runs in CI. No personal data in logs, errors, fixtures or commits. |
| Reusability | 15 | Build on HCM/DIGIT APIs, never around them. Tenant and campaign values come from `config/`, never hardcoded. Modules are small, reusable pieces with clear interfaces in `contracts/`. |
| Commit quality | 10 | Structured messages, one focused change per commit, an issue reference in every commit. |
| Hygiene | 10 | No build output (`dist/`), `node_modules/`, captures or `.env` committed. All work reaches `dastak` through a PR. |
| Steady progress | 10 | Commit and push small working steps as you go, not one big batch at the end. |

## Rules

**Branches and PRs**
- Never push to `main`. Never touch other teams' folders or branches.
- Work on a topic branch named `dastak-<topic>` (not `dastak/<topic>`: git cannot hold that next to the `dastak` branch). It is merged into `dastak` through a PR that references its issue.
- Before merging, run `git pull --no-rebase origin dastak`; the organisers also push to `dastak`.

**Commits**
- Message format: `<area>: <what changed> (#<issue>)`, for example `brain: add fixed wrong-pack reminder (#14)`.
- Areas: server, hcm, duplicate, brain, voice, camera, visit, web, config, ci, docs.
- One logical change per commit. Tests go in the same commit as the code they cover.

**Tests and checks**
- Every module keeps its tests beside its code (`*.test.ts`).
- Before every commit, `npm run lint`, `npm run typecheck` and `npm test` all pass.
- Tests run offline: no keys, no live HCM. Live checks (`test:hcm`, `eval:brain`) are separate scripts and never run in CI.

**Security and privacy**
- Secrets live only in `.env` on the laptop and on the sandbox server, never in code, fixtures, logs or commit messages.
- Use made-up names in fixtures and in every HCM write. Only change HCM records that carry the `dastak-` prefix.
- Photos, audio and video of real people never enter git. Images are gitignored on purpose; never use `git add -f` on a capture.
- Never log HCM or AI error bodies, transcripts, names, phone numbers or GPS. Log only step, status and code.
- Evidence goes to the team's Drive logger, never to the repo.

**Reusability**
- Product variants, age bands, boundaries, mandatory fields, SOP steps and every spoken line come from `config/` (`config/tenants/kb.json`, `config/sops/smc.json`).
- Spoken lines are fixed templates in `smc.json`. Claude reports facts only; it never writes words the worker hears.
- Change `contracts/` only with Tahera's say-so.

**Reporting**
- End every session with a short report in `docs/reports/YYYY-MM-DD-<topic>.md`, in the same PR.
- Keep the module's `NOTES.md` current: how to run, how to test, status, known issues.
