# hack-export: report files

Turns a report spec into a file. Every figure is read from the protected data service (8535) when the file is made, as the person the file is for. Python, stdlib server, port 8514.

## API

- `GET /formats`: the formats, with a label and a line on what each is for.
- `POST /render` (the only route that makes files; there is no `/export`) with `{"spec": {...}, "format": "pdf"}` returns the file. Say who it is for, in the headers:
  - `Authorization: Bearer <their sign-in token>`, passed on unchanged. The token alone decides; demo headers sent beside it are ignored.
  - Or, for now, both `X-Demo-Role` and `X-Demo-Person` (`district` and `district-2`).
  - Nobody named, or a token that doesn't hold: 401. There is no default role. `role` in the body can only narrow a file to `partner`.
  - A scheduled run's ticket (`Authorization: Acting …`) counts like a sign-in. `EXPORT_DEMO_HEADERS=off` refuses the two demo headers.
- Optional, beside `spec` or `document`: `"report": "<id>"`, your own id for the report (letters, digits and `. _ : -`, up to 80). It only goes into the log of who opened what: `ok pdf … who=TENANT.username report=<id>`, or `refused …`. Never a title or a figure. `(unconfirmed)` behind a name means the data service had not accepted that person, or was not asked.
- `GET /healthz`

| Format | What you get |
|---|---|
| pdf | Printable A4 report: cover, contents, charts, map, how the numbers were worked out |
| xlsx | Working spreadsheet: a sheet per section and per status, Excel charts, Definitions, Data |
| docx | Editable Word report with real tables and charts |
| pptx | Short briefing, one message per slide |
| csv | One file, or a zip when there are several sections |
| superset | Zip to import in Superset. No credentials inside; its README says how to connect |
| phone | One tall picture to send in a messaging app |
| message | Short plain text to paste into a message |
| checklist | Printable mop-up list per area, worst first |

Response headers: `X-Report-Audience`, `X-Report-Synthetic`, and `X-Report-Problems` (base64 JSON: sections that were refused, empty or dropped).
Errors are JSON `{"error", "message"}` with 400, 401, 403, 404, 413, 415, 429, 500, 503 or 504. Two files are made at a time and six wait.

## Finished documents, from the report writer only

`POST /render` with `{"document": {...}, "format": "docx"}` and no `spec` draws a finished document as Word, exactly as given (charts in a partner version hold the figure as written, not the full value). No data service is asked, and none of its text is kept or logged.

- Only the writer (8527) can use it: header `X-Writer-Key`, from this machine. Otherwise 403. The key is read once at start from `platform/writer/state/keys/export.key` (`EXPORT_WRITER_KEY_FILE` for another place), so restart this service after a new key.
- The person headers are needed as for any file. A wrong shape gives 400 and names the block.
- Shape: `exporter/finished.py`, with examples in `platform/writer/samples/word-*.json`. Limits: `finished` in `config.json`.
- The figures beside bars are the writer's own strings. A status is a shape and its word. In a line chart, a row with `value: null` makes a gap.

## What every file opens with

**Under the title:** the dates the figures cover, "Data up to" the hour of the last visit in the report's campaign and place (the data service gives clock times by the hour; partners get the day), and what the report is limited to, such as "Two districts: Belepim and Kelodor". A CSV table stays clean, so its dates are in the file name.

**A catalogue report** then gives:

1. **The answer:** the report's own coverage measure, asked exactly as the part that shows it, with its status, count and target.
2. **Up to three places to look at first:** those with no records, then those with the most still to treat.
3. **What to do next** (internal files only).

**No records is not 0%** (`exporter/silent.py`). With every share of a target the number of records is asked too. A share with none reads “No records”, has no status, goes behind the ranked places and is not counted as Low (the whole list is asked, and cut to its length after that); its target still counts in the totals. This holds whether the data service answers 0 or leaves the share empty. In live Superset charts such a share is empty. A short lowest-first list says below which such places it doesn't show (“No records from 1 more: …”; not in partner files, and not under lists filtered by status). The same count gives “Low activity” (fewer than 10 records) in every file, shown or not: such a place isn't counted as Low, and the sentence that counts the Low ones names it too. Not covered: calculated figures (`compute`), and the period before in a comparison, which is left empty when it is 0.

The same holds for each cycle, for the change between cycles and for drop-offs: a place without a visit record in one of the cycles compared reads “No records” and goes last. Lists that leave out places with fewer than 10 records in a cycle name them underneath (“Low activity: …”). For figures handed over by others, an empty share gets no status, unless a missing or zero target stands beside it.

**A report someone built or changed** opens with its own parts, in their order, and has that summary at the end. `model.changed` compares it with the catalogue report in `basedOn`; another column, date or area is not a change.

**Dates** follow the shared rules in `app/catalogue/ranges.mjs` (`exporter/ranges.py` is a copy; a test compares them). When parts cover different dates the summary says so and gives no single result.

**Pages to read** (PDF, Word, PowerPoint, picture) put the place under the title, and leave out columns and key figures that are 0 everywhere in a catalogue report, with one sentence saying so. Excel and CSV keep them. A map or part that covers a whole cycle says so when the report's dates are shorter.

**One place only:** a part that compares places goes down a level, or is left out, when the report covers one place.

**Counts of places** ("13 of 65 health facilities are Low") are over all places in the area. If that isn't known, the sentence is left out.

`exporter/answer.py` works these out with rules and arithmetic, from two extra questions to the data service under the report's filters. No AI. When the pack has a measure for treatments where no target was set, it is named beside the coverage; the name is matched by `no_target_measure` in `config.json`.

The look comes from the `digit` theme in `ui/shared/tokens.json`; a test fails if they drift apart. PDF and phone pictures use Roboto. Word, Excel and PowerPoint files use Calibri, because Roboto isn't on most office computers.

## Parts that bring their own figures

A section with no `query.kind` but with `data.rows` (the neutral report model) is drawn from those rows with its `show`, or as a table if that doesn't fit. `data.measures` fills "How the numbers were worked out".

- Each says "From Superset, read <time>. Not from the reporting data service."
- Partner files leave it out unless `internalOnly` is `false`. If it stays, every plain number counts as people: 1 to 9 is hidden, and a rate shows only beside a count of 10 or more.
- Map positions in such data are never printed.
- The report's filters are not applied to it, and the figures are not checked against ours.

## Rules it keeps

- A campaign filter on every section. A section without a campaign is refused in the file, not guessed.
- A refused or empty section stays in the file with the reason. An empty one says when the last data is from.
- A request that fails makes the whole file fail (503, naming the part). A file never shows a failure as "nothing". 503 from the data service, or its restart, is waited for.
- Answers are cached for 20 seconds, for one person only.
- Clock times are in the campaign's time zone (`time_zones` in `config.json`).
- Most people may not read the measure definitions, so `definitions` in `config.json` holds copies of the few needed here. A test fails when they differ from the published ones. Superset bundles for those people are fixed copies, and say so.
- Status limits come from the pack's own status dimension at run time.
- **Partner files**, by audience or by role: internal and unmarked measures go. Counts of people, visits and events from 1 to 9, rates on such counts, and some larger figures are held back. Targets and stock stay. The rule is in the file's notes.
- **Stored equals printed** in partner files: the cell behind 83.5% holds 0.835, in every format. Internal files keep the full value.
- **Reports made from a dashboard** follow the reading page's rules (`exporter/dashboard.py`): a tab is a plain heading and goes when nothing is under it, "days out of stock" lists only places that had some and counts the others in one line, dates in the drafted conclusion are written out. No figure changes. It doesn't reach files made with "Make a report" in Superset yet.
- **Numbers never break** across two lines in a table: a column is at least as wide as its longest number, total included. A table too wide for that gets smaller type, then a page on its side, then goes on in a second table under the first.
- **No partner version from real data.** Partner files are made only from the data services listed as made up in `config.json` (`made_up_data`); any other is refused with 403 before it is asked anything. A finished document that mentions partners needs a header line starting with "Made-up data" or "Données fictives", else 403 `no_partner_version`. A test copy of the made-up data can be named with `EXPORT_MADE_UP_DATA`.
- **One source for partner versions.** Whoever makes one, every number comes from 8535's partner address (`/api/campaign_partner`), which answers as a partner of that state would be answered; only national and state officers may (others: 403). If that address is missing, the file is refused; the ordinary address is never asked instead. A number beside it from elsewhere could give a left-out one away. This doesn't cover partner files made before 22 December 2026.
- **Dates in partner versions.** Partners' totals have no days. A partner version of a report with dates covers the whole campaign, and the period line, notes and file name say so. A part that asks for a single day by itself is refused. Planned for all tools together: dates inside one cycle become that whole cycle.
- **Maps**: one pin per place, at the average position of its records, coloured and signed by status or value, as in the app. Averages of home positions are rounded to about 1 km. A map of homes with no place is counted in squares, as in the app; squares and places with fewer than five homes are left out. Partner files leave that map out.
- Text from users is escaped everywhere, including spreadsheet formulas.

What partner files can't promise yet: [PRIVACY.md](../../PRIVACY.md). Demo headers are simulated sign-in: anyone on the private network could send them.

**Words in partner files:** a note, conclusion or text part is left out unless it has `internalOnly: false`. A subtitle is always left out. A title someone typed is replaced by the catalogue's unless the report has `titleForPartners: true`. A part's typed title needs `internalOnly: false` on that part. Share settles its `titlesForPartners` list itself and marks the parts it sends; this service does not read that list, so another caller's unmarked parts get a title made from their question.

## Run and test

    uv venv .venv && uv pip install -p .venv -r requirements.txt
    (start the service hack-export)
    .venv/bin/python -m unittest tests.test_export.Maps       # also Answer, Supplied, Formats, Catalogue, SmallNumbers, Safety, People, PartnerWords, SignIn, DateRanges, BuiltAndEmpty, CountsOfPlaces, WordAndWords, Finished; one at a time
    EXPORT_URL=http://... .venv/bin/python -m unittest ...    # test a copy on another port before replacing the live one
    .venv/bin/python render_local.py OUTDIR pdf,xlsx samples/daily-smc.json

Two more test files, for figures held back from partners, exist but aren't published.

## The Superset on 8517

Superset runs in its own container.

- **What runs:** compose project `hack-superset` in `superset/`, one container, Superset 6.1.0 with the DuckDB driver, on 127.0.0.1:8517, 2 GB and 2 CPU limits. Synthetic data only.
- **Start and stop:** `docker compose up -d` in `superset/`. `docker compose down` removes the container **and everything anyone made in it**: Superset's own database is inside the container, with no volume. `restart` keeps it. Don't take it down without asking the others.
- **Sign-in:** one admin, `admin`. The random password is in `.secrets/superset_admin` (mode 600, git-ignored). Never print it, put it in a link or copy it. The bridge owner looks after its other people, roles and row rules.
- **Data:** a read-only copy of the synthetic database at `superset/data/reporting.duckdb`. It doesn't follow 8510. The rows of single visits are mixed within a day, because their order would tell the time of a visit. After the data is rebuilt, run `superset/refresh.sh` (it needs `npm ci` in `platform/access` once); until then its live charts show the old figures. Back up `/app/superset_home/superset.db` first (`superset/backups/`, mode 600).
- **Check:** `superset/prove.py [sample[:partner] ...]` imports bundles and compares every chart with the API. It overwrites the dashboards listed next, and nothing else.

**Which objects belong to exports:** everything imported from a bundle. That is one database called "Campaign reporting data" and, for each report, one dashboard with the report's title, its datasets and its charts. Their UUIDs are made from the report, so the same report always lands on the same dashboard. Charts and datasets get a new UUID when their content changes, because Superset keeps the old chart when it already knows the UUID. Old charts stay behind and can be deleted.

**Adding yours safely**

1. Don't edit the exports objects; the next import overwrites them. Copy them and change the copy.
2. Make your own database connection with your own UUID (`duckdb:////data/reporting.duckdb?access_mode=read_only`). Start your titles and names with your part, such as `bridge: `.
3. Make UUIDs with your own namespace, not the one in `exporter/superset_out.py`.
4. Import with `overwrite=true` only for bundles that hold just your own objects.
5. Keep bundles of what you make: `docker compose down` or a rebuild removes everything.
6. Partner bundles are fixed copies on purpose. Never turn them into live charts on this database: it holds every row, so counts under 10 would show.

## Temporary files

While a file is being drawn, its content lies in `state/tmp-<port>` (or the folder named in `EXPORT_TMP`). Only the account that runs the service can open it. It is removed when the file is done, and the whole folder is emptied at each start, so a stop in the middle of a drawing leaves nothing behind after the next start. Give the service a folder of its own: everything in it is deleted. If the service stops at the start with Python 3.12 and "AF_UNIX path too long", its own folder lies too deep: name a folder with a short path in `EXPORT_TMP`.
