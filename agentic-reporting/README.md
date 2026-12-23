# Agentic Reporting Layer

HCM Hackathon use case 06, by team Null Junction.

Ask for a campaign report in plain words, check how each number was counted, change the report, and send it. A district officer sees their district, a partner sees only what partners may see, and nobody waits for a technical team.

**Everything here uses made-up data and made-up people.** There is no campaign data in this folder.

![The report editor: a report made from a Superset dashboard, with key numbers and a trend](docs/images/editor.png)

![A finished report for one district: the result first, then where to look](docs/images/reading-page.png)

## What it does

- **Reports from approved measures.** A question becomes a query over a fixed list of measures. No language model writes SQL.
- **Shows its working.** Every figure has its formula, dates, area and query.
- **Editing.** Change parts, filters, dates and places. Earlier versions are kept.
- **Templates and a catalogue** of ready-made reports for each role.
- **Gaps and outliers.** Areas that differ from the rest of the campaign, and checks on how records were captured. The rules are in `app/sql/`.
- **Files:** PDF, Word, Excel, PowerPoint, CSV, a phone picture, a short message and a Superset bundle.
- **Sharing, schedules, alerts and an audit trail.** Email goes to a test inbox only. WhatsApp and SMS are previews.
- **One access policy** for every tool, by role and area: `platform/access/policy.yaml`.
- **Superset:** dashboards for each role, under the same access policy. Turning a dashboard into a report, and back, isn't in this copy yet.
- **A report writer** that drafts by fixed rules and checks each sentence against the figures. A model can suggest wording; a person accepts or refuses it.

How the parts fit: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The agentic AI layer: [docs/AGENTIC-LAYER.md](docs/AGENTIC-LAYER.md). What our three earlier prototypes taught us: [docs/product/PROTOTYPES.md](docs/product/PROTOTYPES.md); their code is not here.

## What you can run

With this copy you can start the app on the made-up data and see its figures. They come from [lenspack](https://github.com/theflywheel/lenspack) (Apache-2.0), at its public commit `6a63153` with our changes, which are in [lenspack-changes](lenspack-changes/README.md).

**Not in this copy:** the engine behind "Ask AI". The link between Superset and reports follows in a later push.

| Part | From this copy |
|---|---|
| Tests listed below, access policy, sentence checker, report writer's rules | Needs no service |
| Building the web app and the console | Needs only npm packages |
| Keycloak with the demo people | Needs Docker |
| Figures in the app, on made-up campaign data | Needs lenspack with our changes: the steps below |
| Reports to read and share, and files | Also needs the share and export services: the steps below |
| Ask AI | Not in this copy |
| Reports from Superset dashboards | Follows in a later push |

You need Node 24, pnpm 9, Python 3.12, [uv](https://docs.astral.sh/uv/) and, for some parts, Docker.

### The app with its figures

Run these from this folder. The first part takes several minutes.

```bash
lenspack-changes/apply.sh                                     # public lenspack, with our changes, into lenspack/
(cd lenspack && pnpm install --frozen-lockfile && pnpm build)
for d in platform/access platform/identity/lib/node services/share ui/app; do (cd $d && npm ci); done
(cd ui/app && npm run build)
mkdir -p app/data && node app/scripts/build-data.mjs app/data/reporting.duckdb   # the made-up data, 1 to 2 minutes, 90 MB
platform/identity/identity render                             # makes this machine's own keys; starts nothing
(cd services/export && uv venv -p 3.12 .venv && uv pip install -p .venv -r requirements.txt)
```

Then start four programs, each in its own terminal:

```bash
cd platform/access && node data-service/server.mjs            # the data, with the access policy: 8535
cd services/share && SHARE_SIGN_IN=both SHARE_TICKETS=off node server.mjs   # reports, sharing, schedules: 8515
cd services/export && .venv/bin/python server.py              # files: 8514
cd ui/app && node server/server.mjs                           # the app: http://127.0.0.1:8518
```

We tried these steps on 22 December 2026 in a folder that held only this copy, and then ran the four programs in a container without a network. As "National programme manager", the reports for SMC 2026 show a target achievement of 85.2%. A partner sees only their own area. The export service made a PDF, a Word and an Excel file. "Ask AI" says that the chat can't be reached.

`SHARE_TICKETS=off` means that a scheduled report can't fetch figures for people who sign in for real. The made-up people don't need it.

You choose a made-up person at the top right; there is no password. Keep it on your own machine: this is a simulation of roles, for made-up data only.

The report setup screen: `cd ui/console && node build.mjs`. To check that every report in the catalogue has its data:

```bash
cd app && mkdir -p state && node ../lenspack/packages/hosts/serve/dist/cli.js serve --config lenspack.yaml
node app/catalogue/validate.mjs                               # in a second terminal, from this folder
```

### Sign-in

```bash
cd platform/identity
theme/install --check              # what the DIGIT-style theme would change
./identity up                      # makes its own secrets, then starts Keycloak on 8520
./identity password HCMDEMO state  # a made-up person's password
```

### Settings

Every address is a setting that defaults to this machine: [docs/SETTINGS.md](docs/SETTINGS.md). A container can't reach a program on your machine through `127.0.0.1`, so Superset, ClickHouse and the front door's proxy need your machine's own address. Setup scripts make passwords at random and keep them in files that git ignores.

## Tests

These are written to need no running service. Install first with `npm ci` in `platform/access`, `services/share`, `platform/identity/lib/node` and `ui/app`.

```bash
node --test app/catalogue/anomalies.test.mjs app/catalogue/place-state.test.mjs app/catalogue/compare-years.test.mjs
node --test platform/access/test/policy.test.mjs platform/access/test/keep.test.mjs
node --test platform/door/test/tools.test.mjs
node --test platform/identity/lib/node/test/verify.test.mjs
node --test services/share/test/*.test.mjs
node --test platform/writer/claims/test/claims.test.mjs platform/writer/claims/test/swaps.test.mjs
node --test ui/app/test/claims.test.mjs ui/app/test/swaps.test.mjs ui/app/test/missing.test.mjs ui/app/test/untimed.test.mjs
node ui/shared/check-contrast.mjs
cd platform/writer && uv venv -p 3.12 .venv && uv pip install -p .venv -r requirements.txt && .venv/bin/python -m unittest tests.test_writer
```

The export service's tests mostly need running services. These 15 don't:

```bash
cd services/export && uv venv -p 3.12 .venv && uv pip install -p .venv -r requirements.txt
export EXPORT_LENS=http://127.0.0.1:9 EXPORT_URL=http://127.0.0.1:9        # nothing answers there, on purpose
T=tests.test_export
.venv/bin/python -m unittest $T.Answer.test_colours_are_the_apps $T.Answer.test_places_with_no_records_come_first \
  $T.BuiltAndEmpty.test_catalogue_report_keeps_its_summary_on_top $T.DateRanges.test_the_rules_are_the_shared_ones $T.PartnerSource \
  $T.PartnerWords.test_titles $T.PartnersOwnShare.test_the_rule $T.Safety.test_limits_come_from_the_data \
  $T.SignIn.test_who_opened_what_is_noted_as_a_claim_until_accepted $T.SignIn.test_without_the_made_up_headers \
  $T.SmallNumbers.test_every_answer_stays_possible $T.SmallNumbers.test_words_match_the_share_service $T.Supplied.test_random_lists_survive_a_known_total
```

**Not tested from this copy:** the containers (Keycloak, Superset, ClickHouse, storage) with changed address settings, and every browser, sign-in, storage and gateway test that needs them running.

Other tests ask the running services the same questions as each made-up person, or walk through the app in a browser. Each folder's README names them.

## Unfinished

- The chat engine and the link between Superset and reports are not in this copy.
- WhatsApp and SMS are not connected. Email reaches only a test inbox.
- One role and one area for each person. Two roles means no access.
- It follows DIGIT 3's public documentation, but has not been connected to a DIGIT 3 installation.
- The demo runs on plain http, on one machine, with no backups. `platform/identity/README.md` lists what must change before real use.
- It was not tested with field users. French texts need a native speaker's check.
- A link ending in `do=send` opens the editor without the Send window.

### Known limits of the access rules

Every person, place and figure here is made up, so today these limits expose nothing real. Each must be closed before real data comes in.

- **Demo people:** by default the app and the report writer also accept made-up people without a password, so that you can try each role. The share service does so only with `SHARE_SIGN_IN=both`. That is a simulation, not security. `SIGN_IN=token` and `WRITER_SIGN_IN=token` end it.
- **Partners and Superset:** partners get no dashboards when Superset reads DuckDB files, because Superset shows a dataset's SQL text to everyone who may open the dataset. Partners use the app and its partner versions instead.
- **Lists of staff:** the app and the share service give names only of people someone may send to. The share service can still list others by role and place. While the made-up people are switched on, the menu to pick one is open to everybody.
- **Superset's scheduled reports stay off:** they would run with the rights of the report's owner, for everyone on the mailing list.
- **ClickHouse:** someone who may write SQL can see how many rows a whole table has, though not the rows.
- **Second organisation:** its people were tested for getting nothing, because it has no figures of its own. One copy of the app, the share service and the writer serves one organisation.
- **Single visits:** some roles can still see a visit's exact result and time in a small area. A stricter rule follows in a later push.
- **Preview of a partner version:** when a national officer previews one in the editor, the preview uses their own figures. The downloaded file uses partner figures.
- **Partner versions:** stricter rules for time ranges follow in a later push.
- **Temporary files:** the export service draws files in the system's shared temporary folder. Run it on a machine or in a container of its own. A private folder follows in a later push.
- **Several tools on one web address** can reach each other's pages in the browser. Give Superset an address of its own.

## Licences

No licence covers this folder yet: this repository has none at its root, and the MIT licences in some of its other folders are for those folders. Fonts, map outlines and other people's work: [THIRD-PARTY.md](THIRD-PARTY.md).
