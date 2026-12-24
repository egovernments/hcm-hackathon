# Checks

`.github/workflows/agentic-reporting.yml` runs these on each push to our branch that changes this folder. Any finding fails the run. The rules behind them: [QUALITY.md](QUALITY.md). By hand, from `agentic-reporting/`:

| Check | Command |
|---|---|
| Mistakes in the code, and length of files | `npm ci --prefix ci`, `pip install -r ci/requirements.txt`, then `ci/lint.sh` (needs shellcheck) |
| Tests | `./test.sh` for every part, or `ci/test.sh ci`, or `data`, `field`, `engine`, `access`, `share`, `writer`, `export`, `app` for one |
| Keys and passwords | `gitleaks dir . --config ci/gitleaks.toml --redact=100` |
| Known holes in packages | `osv-scanner scan source --config ci/osv-scanner.toml --recursive .` |
| Commit messages, by [COMMITS.md](COMMITS.md), and a test with each fix | `node ci/commits.mjs` |

You need Node 24 and Python 3.12. An exception stands in `ci/gitleaks.toml` or `ci/osv-scanner.toml`, with its reason.

## The rules for JavaScript and TypeScript

[oxlint](https://oxc.rs), at the version in `ci/package.json`, with the rules in `.oxlintrc.json`: all its rules for mistakes, and more for faults such as unreachable code, a comparison with `==`, or an error thrown without the one that caused it. They are about mistakes, not style. `test/lint.test.mjs` plants faults and expects each to be caught. No folder is exempt. Five rules are off everywhere, because what they find here is meant:

| Off | Why |
|---|---|
| `no-control-regex` | Control characters are looked for on purpose, to take them out of names, messages and addresses |
| `unicorn/no-thenable` | The comparison with an earlier year has the parts `now` and `then` |
| `unicorn/no-useless-spread` | A list is copied first when it changes during the loop |
| `unicorn/prefer-string-starts-ends-with`, `unicorn/no-new-array` | Style |

## What does not run here

| Left out | Why |
|---|---|
| `services/export/tests/test_export.py`, all but 24 tests | They ask the data service for figures |
| `ui/app/test/*.mjs` without `.test` in the name (`redirects.mjs` and `fill.mjs` do run), `ui/console/test` likewise, `ui/app/src/read`, `ui/app/src/chat/test` | They walk through the running app in a browser |
| `platform/access/matrix` | It asks every running service the same questions as each person |
| `platform/identity/test`, `platform/identity/gateway`, `platform/door/test/door.test.mjs`, the sign-in through Keycloak in the two identity libraries | They need Keycloak |
| `platform/storage/test`, all but `opened.test.mjs`, `decide.test.mjs`, `server.test.mjs` and `tasks-rules.test.mjs` | They need Keycloak and the file store |
| `people`, `roles`, `same-numbers` and `sql-page` in `platform/warehouse/test`; `platform/access/data-service/same-totals.mjs`; `platform/superset-dashboards/test` | They need ClickHouse or Superset |
| `app/catalogue/ranges.test.mjs`, `app/catalogue/validate.mjs` | They need the made-up data and the data service |
| `platform/engine/ui/dev/browser-check.mjs` and `keycloak-check.mjs`, `ui/app/src/superset/test/e2e.mjs` | They need a browser; the first lines of each file say how to run it |
| `platform/engine/gate/test/prove-http.mjs`, `platform/engine/agents/situations/chain-fake.mjs` | They start whole engines on fixed ports; run them by hand after a change to the gate or to the way to the model |
| `platform/writer/eval` | It scores whole reports rather than testing code; the cases named `live-` need the data service |
