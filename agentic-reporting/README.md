# Agentic Reporting Layer

HCM Hackathon use case 06, by team Null Junction.

Ask for a campaign report in plain words, check how each number was counted, change the report, and send it. A district officer sees their district, a partner sees only what partners may see, and nobody waits for a technical team.

**Everything here uses made-up data and made-up people.** There is no campaign data in this folder.

![The report editor: one part of a report, with its dates, and Send at the top right](docs/images/editor.png)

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
- **Event log and replay:** a past campaign runs again as if it were live; rules and system agents propose actions, and one gate decides. Every channel is a stand-in; only email can go to a test inbox, if you switch it on: [platform/engine](platform/engine/README.md).
- **Report by call:** a page like a phone call. A field supervisor says what happened, hears it read back and confirms it, and the engine can ring the officer in charge with the reports put together. It works with typed words; a voice needs your own Deepgram key: [platform/call](platform/call/README.md).
- **A report writer** that drafts by fixed rules and checks the figures in each sentence. A model can suggest wording; a person accepts or refuses it.

**Try it in nine steps:** [SUBMISSION.md](SUBMISSION.md). **What happens to data:** [PRIVACY.md](PRIVACY.md).

How the parts fit: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The agentic AI layer: [docs/AGENTIC-LAYER.md](docs/AGENTIC-LAYER.md).

## What you can run

With this copy you can start the app on the made-up data and see its figures. They come from [lenspack](https://github.com/theflywheel/lenspack) (Apache-2.0), at its public commit `6a63153` with our changes, which are in [lenspack-changes](lenspack-changes/README.md).

**Not in this copy:** the engine behind "Ask AI". The link between Superset and reports follows in a later push.

| Part | From this copy |
|---|---|
| Tests listed below, access policy, sentence checker, report writer's rules | Needs no service |
| Building the web app and the console | Needs only npm packages |
| Keycloak with the demo people | Needs Docker |
| Figures in the app, on made-up campaign data in ClickHouse | Needs ClickHouse, and lenspack with our changes: `./start.sh` |
| Reports to read and share, and files | The same |
| Ask AI | Not in this copy |
| Reports from Superset dashboards | Follows in a later push |

You need git, Node 24, Python 3.12 and ClickHouse 25.8, which comes with Docker or as [one program](https://clickhouse.com/docs/install). Some parts need Docker and [uv](https://docs.astral.sh/uv/).

### The app with its figures

```bash
./start.sh        # then open http://127.0.0.1:8518
```

The first start takes ten to twenty minutes: it fetches lenspack with our changes, builds it, installs the packages, makes the made-up data (90 MB) and loads it into ClickHouse. Every figure is read from there; DuckDB is only the tool that makes the data. Later starts take under a minute. The script is short and shows each step. It starts six programs on this machine only: ClickHouse, the data service with the access policy, the share service, the export service, the report writer and the app. With Docker it also starts the test inbox for emails.

We tried the start on 24 December 2026 in a container without network, with ClickHouse as a program. Lenspack and the packages had been fetched and built before. It was ready after three minutes, the second time after half a minute, and all 74 plain measures were the same as in the file the data comes from. The whole way from nothing, with the steps in [SUBMISSION.md](SUBMISSION.md) in a browser, was last tried on 23 December, before the move to ClickHouse.

`SHARE_TICKETS=off` means that a scheduled report can't fetch figures for people who sign in for real. The made-up people don't need it.

You choose a made-up person at the top right; there is no password. Keep it on your own machine: this is a simulation of roles, for made-up data only.

The report setup screen shows the real PDF as its preview, so it needs Poppler (`pdfinfo`, `pdftotext` and `pdftoppm`; the package is `poppler-utils`, or `poppler` in Homebrew). While `./start.sh` runs, in a second terminal:

```bash
cd ui/console && node build.mjs && node server.mjs            # then open http://127.0.0.1:8540
```

With `SETUP=http://127.0.0.1:8540 ./start.sh`, the editor's "More" menu also opens a report made from a template there.

To check that every report in the catalogue has its data:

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

```bash
./test.sh            # every test that needs no running service; installs what it needs
./test.sh writer     # one part: data, field, engine, access, share, writer, export or app
```

What this leaves out, and why, is in [ci/README.md](ci/README.md).

**Not tested from this copy:** the containers (Keycloak, Superset, storage) with changed address settings, and every browser, sign-in, storage and gateway test that needs them running. ClickHouse's container was started on another port and loaded.

Other tests ask the running services the same questions as each made-up person, or walk through the app in a browser. Each folder's README names them.

## Unfinished

- The chat engine and the link between Superset and reports are not in this copy.
- Rewriting a sentence that holds live figures is switched off. It needs a part of the file export that isn't in this copy.
- **Superset reads a copy of the made-up data as a DuckDB file,** not ClickHouse. The app and its reports read ClickHouse.
- **Superset dashboards add up campaigns** when somebody empties the campaign filter, without a warning. "Clear all" is hidden for that reason. A seasonal malaria campaign counts children and a bed net campaign counts households, so that sum means nothing. Choose one campaign.
- WhatsApp and SMS are not connected. Email reaches only a test inbox.
- One role and one area for each person. Two roles means no access.
- It follows DIGIT 3's public documentation, but has not been connected to a DIGIT 3 installation.
- The demo runs on plain http, on one machine, with no backups. `platform/identity/README.md` lists what must change before real use.
- It was not tested with field users. French texts need a native speaker's check.

### Next steps, in this order

1. Close the known limits of the access rules below, and get answers to the open questions in `platform/access/policy.yaml`.
2. Load real HCM tables instead of the made-up file, with every trap in [DEFINITIONS.md](docs/data/DEFINITIONS.md#traps-in-real-data) handled.
3. Get ready for real data: https, backups, no made-up people, and how long everything is kept ([PRIVACY.md](PRIVACY.md#before-real-data)).
4. Connect to a running DIGIT installation, for sign-in first.
5. Try it with field users, and have the French texts read by a native speaker.

### Known limits of the access rules

Every person, place and figure here is made up, so today these limits expose nothing real. Each must be closed before real data comes in.

- **Demo people:** by default the app, the report setup console, the report writer, the data service and the engine also accept made-up people without a password, so that you can try each role. The share service does so only with `SHARE_SIGN_IN=both`, which `start.sh` sets. That is a simulation, not security. `SIGN_IN=token` (app, console and engine), `WRITER_SIGN_IN=token`, `SHARE_SIGN_IN=token` and `DEMO_HEADERS=no` (data service) end it.
- **Partners and Superset:** partners get no dashboards when Superset reads DuckDB files, because Superset shows a dataset's SQL text to everyone who may open the dataset. Partners use the app and its partner versions instead.
- **Lists of staff:** the app and the share service give names only of people someone may send to. The share service can still list others by role and place. While the made-up people are switched on, the menu to pick one is open to everybody.
- **Superset's scheduled reports stay off:** they would run with the rights of the report's owner, for everyone on the mailing list.
- **ClickHouse:** someone who may write SQL can see how many rows a whole table has, though not the rows.
- **Second organisation:** its people were tested for getting nothing, because it has no figures of its own. One copy of the app, the share service and the writer serves one organisation.
- **Single visits:** lists show a grouped result. Treated, refused, absent, house closed and ineligible are named; every other result reads "Not treated, other reason" and has the day only, without the hour. Superset, ClickHouse, the SQL page and downloaded datasets give no role the exact time or the exact result of a visit. Some roles can still count a rare result, such as a death, by community and day. Such a count can be about one child. This must be closed before real data comes in. Who can count what: [PRIVACY.md](PRIVACY.md).
- **Hours of one worker:** staff roles can still see times of day that belong to a single field worker, such as working hours and phone syncs. This must be closed before real data comes in.
- **Preview of a partner version:** when a national officer previews one in the editor, the preview uses their own figures. The downloaded file uses partner figures.
- **Partner versions:** some held-back figures can still be worked out from the ones shown, so no real partner should get an account yet.
- **Temporary files:** while the export service draws a file, its content lies in a folder that only the service's own account can open. After a crash it stays there until the next start.
- **Several tools on one web address** can reach each other's pages in the browser. Give Superset an address of its own.

## Licences

No licence covers this folder yet: this repository has none at its root, and the MIT licences in some of its other folders are for those folders. Fonts, map outlines and other people's work: [THIRD-PARTY.md](THIRD-PARTY.md).
