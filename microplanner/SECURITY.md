# Security and privacy

## Rules we follow

| Rule | How it is enforced |
|---|---|
| No secrets in the repo | Every `*.env` is gitignored and kept out of the Docker image; the `*.env.example` files hold placeholders and the local Docker database only. CI runs a gitleaks secret scan. |
| Secrets never printed | `ANTHROPIC_API_KEY`, `MP_ACCESS_PASSWORD`, `MP_HCM_AUTH_TOKEN`, `MP_DATABASE_URL` and `MP_TEST_DATABASE_URL` are `SecretStr`: they show as `**********` in logs and reprs (tested). Startup errors name the host and port, never the password. |
| No data about people (D8) | A column with names or phone numbers is recognised by Claude or by code, also with the AI off. Its cells are removed from `sheet_row` and never returned again; the header stays (tested). |
| Nothing personal before the mapping either | Until a sheet is mapped, its rows are shown without the cells below a header that reads like a personal column, and without phone numbers and e-mail addresses in any column (tested). |
| A public server asks for a password | With `MP_ACCESS_PASSWORD` every request except `/health` needs it (HTTP Basic), also `/docs`; it is compared in constant time and never logged. With `MP_ENV=prod` the API does not start without it (tested). |
| Claude sees as little as possible when it reads files | It gets the headers and the distinct values of category columns (e.g. "Motor bike"), never village names, numbers or cells of personal columns (tested). Its answers can only choose existing fields and codes, so text in a file can't make it do anything else. |
| The assistant can only read and propose | Asked a question, Claude can use a fixed list of tools. They give it names of places, their sums, the standard figures and the open questions, never households, staff, contacts or cells of a file. No tool writes: a change is made by the user with a button, so text in a name can't change a plan. A number that no tool gave is not shown (tested). LangSmith tracing is switched off in the code; the conversation is not stored. |
| Users are ids (D8) | Users are stored as HCM ids. The `X-User-Id` header must match `^[A-Za-z0-9_.:-]+$`, so names and e-mail addresses are refused (tested). |
| One name, and only one place for it | The planner types the name of the person who answers for a health area (`collection_area.person_name`), so that they know whom to ask. No phone number and no e-mail address is stored, from the Excel list only the health area and the name are read, and the file is not kept. The name is never in the history or in the plan, and never sent to the AI (tested). |
| A link opens one form | A person in the field has no user: their link is the key. It is signed with `MP_LINK_SECRET` (HMAC-SHA256), opens one health area, ends when the planner says so, and is sent in a header, never in an address the server logs. Every wrong link gets the same 404. The planner looks at every answer before it counts (tested). |
| Answers are checked on the server | The form is made on the server from the campaign template; an answer must follow its JSON Schema, sizes are limited, and a text with a phone number or an e-mail address is refused (tested). |
| Synthetic data only | Fixtures in `tests/fixtures/` and the demo use the invented Test District. No real campaign data is committed. |
| Input validated at the boundary | Request bodies forbid unknown fields; names, notes, codes and ids have length limits and code-shaped patterns (tested). |
| Households stay anonymous | Of a household file only four columns are read: boundary code, position, number of people. Positions are rounded to about 100 m, other columns are never stored, and the file itself is not kept, only its SHA-256. No API returns a single household (tested). |
| Small counts are hidden | A village with fewer than 5 households in the last campaign (`MP_MIN_HOUSEHOLDS`) shows no number and no position from them, for the planner and on the form, and is left out of the sums of its health area (tested). |
| Buildings and outlines hold no people | A building is a point with a roof size: no name, address or number of people. Of an outline file only the code and the shape are read (tested). Google's file is read on our server; no position goes to another service. |
| Uploads are limited and checked | Only `.csv`, `.tsv`, `.txt` and `.xlsx` (outlines: `.geojson`, `.json`), 10 MB per file (`MP_MAX_UPLOAD_BYTES`). A larger request is refused while it arrives. An xlsx may unpack to 100 MB at most, checked before it is opened (zip bombs). At most 50 sheets, and 20,000 rows and 200 columns per sheet (all tested). |
| Uploaded files can't choose where they are saved | Stored under generated ids, never the user's file name, and storage keys can't leave the storage folder (tested). The API never returns the storage path. |
| Bytes of failed files are not kept | A photo of a register could show names, so only its name, size, fingerprint and the reason are recorded (tested). |
| Output files hold no data about people | The package and the Excel file contain only cells of columns that feed the plan, and user ids (tested). |
| HCM's campaign file is not kept | It also has the campaign's users with phone numbers and passwords. It is filled in memory and sent back with `Cache-Control: no-store`; only the target sheet is used, and only fingerprints and counts are logged (tested). While it arrives, a file over 1 MB waits in the server's temporary folder, and is deleted with the request. |
| Output files are proven unchanged | Their SHA-256 is saved with them and compared on every download; a changed file is not handed out (tested). They are sent as attachments, never shown by the browser. |
| Text in Excel stays text | A village called `=HYPERLINK(...)` can't become a formula in the file we make (tested). |
| No SQL built from input | All queries go through SQLAlchemy with bound parameters. The one f-string SQL (`recreate_database`) only accepts names matching `*_test` / `*_demo`. |
| Errors don't leak internals | Validation errors name the field and the rule but never echo the rejected value (tested). Domain errors return a short message; unexpected errors return FastAPI's generic 500; HCM failures return "The HCM request failed" and are logged server-side only. |
| HCM's tables are only read | Every statement on the schema `hcm` is a `SELECT`. Of a household only the village, position, number of people and date are read; `individual` and `household_member` are never touched (D8). |
| Of HCM's staff only id, name and roles | Who works in a health area comes from `eg_hrms_jurisdiction`, `eg_hrms_employee`, `eg_user` and `eg_userrole_v1`. `eg_user` also has passwords, phone numbers and e-mail addresses, so give the user of the database **single columns** and not the table: `GRANT SELECT (id, uuid, name, active, tenantid) ON hcm.eg_user` (tested). Without any right on them the app works too. We keep the name and id of the one person who is asked, never in the history. |
| HCM's answers are not trusted | They are checked against the expected shape before use; anything else is a 502 (tested). Place names go to HCM in no request: the tree is fetched by the plan's boundary code and compared here. |
| History can't be rewritten | `change_log` refuses `UPDATE` with a database trigger (tested). |
| Dependencies checked | CI runs `pip-audit` on the locked versions. Ruff's `S` (bandit) rules run on every change. |

## Known gaps (accepted for now)

| Gap | Impact | Mitigation now | Fixed in |
|---|---|---|---|
| **No login per person.** The caller's id comes from the `X-User-Id` header, trusted as sent | Anyone who can reach the API and knows the shared password can act as any user id, and read or decide any plan of this tenant | `MP_ACCESS_PASSWORD` keeps strangers out on a public server. Plans of other tenants answer 404. Synthetic or anonymised data only | The HCM login (after L8): take the user from the HCM auth token and check roles |
| No per-user permissions (who may decide issues, who may finalise) | Any user of the tenant can decide any issue | Every decision is logged with the user id in `change_log`, so it can be traced | The HCM login, with HCM roles |
| No rate limiting or CORS settings, and no limit on the number of files per plan | Someone with the password can fill the disk with many small uploads, and someone without can keep guessing (hopeless for a random password of 48 characters). A web page on another site can't call the API from a browser (no CORS headers, and the `X-User-Id` header forces a preflight) | The shared password. The web app needs no CORS: it passes `/api` on from its own address | Together with the HCM login |
| Personal cells are stored from the upload until the sheet is mapped | They are not shown, but someone with access to the database could read them in that time. A name below an unusual header is shown | Synthetic data only. Mapping is the step right after the upload | Before any real data is used |
| The original file stays on disk, with its personal columns | Someone with access to the server's storage could read them. It allows undoing a wrong "personal data" mark | The API never returns uploaded files. Synthetic data only | Before any real data is used: agree on how long files are kept |
| A lone household far from others can still be guessed from its rounded position | Someone with access to the database could connect it to a family | Synthetic data only. The API returns sums per village, never single households, and nothing for a village with fewer than 5 of them | Before any real data is used: agree on how long households are kept, or keep only the sums |
| A personal column with an unusual header, or a name typed into another column, may not be recognised | The names stay in `sheet_row`; in a category column they could reach Claude | The user can mark any column as personal data. A category column has 50 different values at most (`MP_MAX_CATEGORY_VALUES`) | Before any real data is used |
| The local Docker database uses a fixed dev password (`docker-compose.yml`, `.env.example`, CI) | None outside a developer machine: the container listens on localhost only and holds synthetic data | Never reuse it for a shared or hosted database | — |

## If a secret leaks

1. Rotate or revoke it first (Anthropic console, database password). Deleting the line does not make it safe.
2. Remove it from the code, and from history where possible.
3. Tell the team, and note it here with the date.
