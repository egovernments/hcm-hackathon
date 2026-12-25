# Settings

Every address is a setting with a default on this machine. Set it in the environment of each program that uses it.

## Where the parts are reached

| Setting | Part | Default |
|---|---|---|
| `HOME_URL` | Front door | `http://127.0.0.1:8500` |
| `OPEN_DATA_URL` | Campaign data without the policy | `http://127.0.0.1:8510` |
| `EXPORT_URL` | Export | `http://127.0.0.1:8514` |
| `SHARE_URL` | Share | `http://127.0.0.1:8515` |
| `INBOX_URL` | Test inbox | `http://127.0.0.1:8516` |
| `SUPERSET_URL` | Superset | `http://127.0.0.1:8517` |
| `APP_URL` | App | `http://127.0.0.1:8518` |
| `CHAT_URL` | Chat engine (not in this copy) | `http://127.0.0.1:8519` |
| `IDENTITY_URL` | Keycloak | `http://127.0.0.1:8520` |
| `BRIDGE_URL` | Link between Superset and reports (later) | `http://127.0.0.1:8521` |
| `S3_URL` | File store | `http://127.0.0.1:8522` |
| `S3_ADMIN_URL` | File store's admin screen | `http://127.0.0.1:8523` |
| `CLICKHOUSE_URL` | ClickHouse | `http://127.0.0.1:8524` |
| `SQL_URL` | SQL page | `http://127.0.0.1:8525` |
| `ACCESS_URL` | Access console | `http://127.0.0.1:8526` |
| `WRITER_URL` | Report writer | `http://127.0.0.1:8527` |
| `FILES_URL` | Files service | `http://127.0.0.1:8528` |
| `TRIAL_SUPERSET_URL` | A second Superset, for tests only | `http://127.0.0.1:8533` |
| `DATA_URL` | Campaign data with the policy | `http://127.0.0.1:8535` |
| `CONSOLE_URL` | Address of report setup while it was a page of its own. Only the sign-in still knows it | `http://127.0.0.1:8540` |
| `TASKS_URL` | Background tasks | `http://127.0.0.1:8542` |

Some programs also have an older name of their own, such as `WRITER_LENS`, `SHARE_DATA_URL` or `REPORT_BRIDGE_URL`. It wins over the name above.

## Where a part listens

| Setting | For |
|---|---|
| `HOST`, `PORT` | App, front door, share, files service, SQL page, bridge, data service |
| `WRITER_HOST`, `WRITER_PORT`; `EXPORT_HOST`, `EXPORT_PORT`; `ACCESS_HOST`, `ACCESS_PORT` | Report writer; export; access console |
| `FIELD_HOST`, `FIELD_PORT` | Field simulation, 18595 unless set |
| `ENGINE_HOST`, `ENGINE_PORT` | Event log and replay, 8580 unless set |
| `ENGINE_STATE` | Folder for the engine's log and its simulated messages, `platform/engine/state` unless set |
| `ENGINE_RULES` | Folder with the engine's rules, `gate/rules` unless set |
| `ENGINE_SIGNIN_URL`, `ENGINE_SIGNIN_PORT` | The engine's entrance with Keycloak: its address for people, and its port |
| `ENGINE_CALLS`, `ENGINE_CALLS_AFTER` | `on` lets the engine collect reports by call and ring the officer's call page; off unless set. How many callers are enough, instead of the rule in `gate/rules/calls.yaml` |
| `CALL_HOST`, `CALL_PORT`, `CALL_ENGINE` | Call page: its address, 18700 unless set, and the engine it reports to. All its settings: `platform/call/README.md` |
| `CALLS_TENANT`, `CALLS_EVERY` | Table of calls (`platform/warehouse/calls.mjs`, with the path of the engine's log): organisation of the rows, `ng.state` unless set, and seconds between two looks, 15 unless set |
| `GATE`, `STAND_IN`, `STATE`, `ORIGINS`, `SIGN_IN`, `START`, `APP_COPY` | Comments on the screens: see `platform/feedback/README.md` |
| `APP`, `STATE`, `FROM`, `CHAT_SETTINGS`, `MORE`, `PORT` | Page about the AI chat: see `platform/chat-log/README.md` |
| `CALL_LINE`, `DEEPGRAM_API_KEY` | `voice` speaks and listens through Deepgram, which costs money and needs your key; typed words unless set |
| `CALL_MIND`, `ANTHROPIC_API_KEY` | `on` lets a model sort what callers on the call page want. It costs money and needs your key; off unless set. A check holds back what may be about somebody's health, but it is [no guarantee](../platform/call/README.md#decisions-and-limits) |
| `ENGINE_THINK` | The engine's stand-in for a model: `stand-in` unless set, or `off` |
| `ENGINE_EMAIL`, `ENGINE_EMAIL_KEY_FILE`, `ENGINE_EMAIL_AT` | `test-inbox` sends the engine's emails to the test inbox; off unless set. The file with its key for the share service, and that service's address on this machine, `http://127.0.0.1:8515` unless set |
| `ASKED_DIR` | A folder for the data service's log of who asked what, with the SQL ([what it holds](../PRIVACY.md)). Off unless set |
| `AUDIT_LOG` | The same folder, for the share service, which only reads it: the audit page at `/share/audit.html` in the reports app shows people their own questions. `platform/access/state/asked` unless set. Not live yet, and no menu leads to the page yet |
| `SHARE_AUDIT_SQL` | Roles that see the SQL of their own questions on that page, with commas between: `analyst` unless set. Partners never see any. The data service keeps SQL for analysts only, whatever stands here |
| `SHARE_AUDIT_DEMO` | `on` counts questions asked with only a role header as that person's own, for trials; off unless set |
| `ENGINE_REAL_MODEL` | The model the engine asks instead of its stand-in. It costs money, and needs one of the next two lines. A check holds back what may be about somebody's health, but it is [no guarantee](../platform/engine/README.md#known-limits) |
| `ENGINE_SPEND_FILE` | Straight to Anthropic, with `ANTHROPIC_API_KEY`: the file with the record of costs, at most 5 USD a day |
| `ENGINE_MODEL_URL`, `ENGINE_MODEL_KEY` | Through a LiteLLM server, which holds the budget: its address and key |
| `TASKS_PORT` | Background tasks, served by the files service |
| `BIND` with `IDENTITY_PORT`, `SUPERSET_PORT`, `CLICKHOUSE_PORT`, `S3_PORT`, `INBOX_PORT` | Ports of the containers |
| `S3_ADMIN_PORT`, `SMTP_PORT` | On this machine only, whatever `BIND` says |

## Special cases

- **A path of its own** for the app on a shared name: `BASE_PATH`, such as `/reports`, when building and when starting it, with `PUBLIC` and `SIGN_IN=token`.
- **Open in Superset** in report setup shows only with `BRIDGE` and `SUPERSET` set. The bridge isn't in this copy.
- **Set at build time:** `VITE_HOME_URL` and `VITE_SUPERSET_URL`, the two links inside the web app. `VITE_SUPERSET_REPORTS=1` shows the hint about starting a report in Superset; leave it off until that link follows.
- **Keycloak** must know each address people come back to. Set the names above when you run `./identity up`; for a running Keycloak, use `./identity sync-clients`.
- **ClickHouse** reads files from `S3_URL` and `S3_HOST`, as its container reaches them. The data service finds ClickHouse through `CLICKHOUSE_URL`, or `HCM_CLICKHOUSE` for it alone, and its two passwords in the file `HCM_CLICKHOUSE_KEYS`, which the loader makes. `HCM_DATABASE` (`reporting`) holds the figures; `HCM_SERVING` (`serving`) is the service's own and is emptied at each start, so two services must never share it.
- **Without Docker,** `platform/warehouse/local.sh` starts the program named in `CLICKHOUSE`, on `CLICKHOUSE_PORT` and `CLICKHOUSE_NATIVE_PORT` (8524 and 8529 unless set).
- **`ALLOWED_ORIGINS`** and **`WRITER_FRAMES`** say which pages may call the share service and show the writer inside them.
- **The web app's server:** `SIGN_IN` (`both`; `token` ends the demo people), `DASHBOARDS` (off; `1` shows the Dashboards page), `DASHBOARD_FRAME` and `SHARED_ORIGIN` (off; only for Superset on the app's own address), `APP_ACCOUNT` (off; `1` reads descriptions with the app's own account), `TENANT` (`HCMDEMO`), `MINE` (`state/mine`, people's unfinished work) and `OPENED` (`state/opened`, who opened what, without names).
- **The share service:** accepts demo people only with `SHARE_SIGN_IN=both`. Without it, only a real sign-in counts.
- **Made-up data only:** the app says "Made-up data" only for `MADE_UP_DATA_URL`, and the writer works only with ports 8510, 8535 and `WRITER_MADE_UP_PORT`.
- **Files of settings:** `home/links.json` (the tools on the home page), `platform/access/readers.json`, `platform/access/data-service/config.json` and `app/lenspack.yaml`. The last one holds the date of the data. Without it, or without `app/catalogue/catalogue.json`, the app, the share service and the export service don't start, because reports would count from today. `platform/identity/issuers.json` is written by `./identity`.
- **Not settings:** addresses inside a container, and made-up addresses in tests.
