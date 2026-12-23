# Report files

This service turns a report into a file: PDF, Word, Excel, PowerPoint and five more. It reads every figure from the data service when the file is made, as the person the file is for. No AI is involved.

## Run and test

Start the data service first (see the [main README](../../README.md)). Then, in this folder:

    uv venv .venv && uv pip install -p .venv -r requirements.txt
    .venv/bin/python server.py                                            # http://127.0.0.1:8514
    .venv/bin/python render_local.py OUTDIR pdf,xlsx samples/daily-smc.json   # files without this service
    ../../ci/test.sh export                                               # the tests that need no running service

The other tests in `tests/test_export.py` need this service and the data service. Run them one class at a time: `.venv/bin/python -m unittest tests.test_export.Maps`.

| Setting | What it is |
|---|---|
| `EXPORT_HOST`, `EXPORT_PORT` | Where it listens: `127.0.0.1`, `8514` |
| `EXPORT_LENS` | The data service: `http://127.0.0.1:8535` |
| `EXPORT_DEMO_HEADERS=off` | Refuses the made-up sign-in below |
| `EXPORT_TMP` | A folder for half-made files. Give it one of its own: **everything in it is deleted at each start** |
| `EXPORT_WRITER_KEY_FILE` | The key of the report writer |

Limits on size, time and files at once are in `config.json`.

## API

`POST /render` with `{"spec": {...}, "format": "pdf"}` returns the file. `GET /formats` lists the formats, `GET /healthz` says if it runs.

| Format | What you get |
|---|---|
| `pdf` | A4 report with contents, charts, a map and how the numbers were worked out |
| `docx` | Editable Word report with real tables and charts |
| `xlsx` | A sheet per section, Excel charts, definitions and data |
| `pptx` | Short briefing, one message per slide |
| `csv` | One file, or a zip for several sections |
| `superset` | Zip to import in Superset, without passwords |
| `phone` | One tall picture for a messaging app |
| `message` | Short plain text |
| `checklist` | Printable list per area, worst first |

**Say who the file is for.** Send their sign-in as `Authorization: Bearer <token>`; the data service decides what they see. For trying it out, `X-Demo-Role` and `X-Demo-Person` name a made-up person instead. Anyone who reaches the service could send those, so switch them off outside a demo. Without either, the answer is 401.

**Errors** are `{"error", "message"}` in plain words. A section that was refused or is empty stays in the file with the reason, and is listed in the header `X-Report-Problems`. If a question to the data service fails, there is no file (503): a file never shows a failure as "nothing".

**Finished documents:** the report writer sends `{"document": {...}, "format": "docx"}` with its key and gets it as Word, exactly as written. The shape is in `exporter/finished.py`.

## What stands in a file

- **At the top:** the dates, "Data up to", and what the report is limited to. A report from the catalogue then gives its result, up to three places to look at first and, for our own people, what to do next. A report somebody built starts with its own parts.
- **No records is not 0%.** Such a place reads "No records", has no status, comes last and isn't counted as Low.
- **Status limits** come from the data service, not from this one.
- **Dates** follow `app/catalogue/ranges.mjs`; a test compares our copy with it. Clock times are in the campaign's time zone.
- **Every section belongs to a campaign.** One without is refused, not guessed.
- **Numbers don't break** across two lines in a table.
- **Figures from elsewhere** (a section with its own `data.rows`) say where they come from. They aren't checked against ours, and the report's filters don't apply to them.
- **Text from people is escaped,** also where a spreadsheet would read it as a formula.
- **Colours** come from `ui/shared/tokens.json`; a test fails if they drift apart.

## Files for partners

- Every figure comes from the data service's address for partners. If that is missing, there is no file.
- Only national and state officers can make them, and only from data that is listed as made up in `config.json`.
- Internal measures are left out, and small counts are held back. The file's notes say so.
- They cover the whole campaign, because partners' totals have no days. A part about a single day is refused.
- Maps of homes are left out.
- A note, conclusion or text part appears only if it is marked for partners (`internalOnly: false`).

What this can't promise yet is in [PRIVACY.md](../../PRIVACY.md).

## A Superset to try the bundles

`superset/` starts Superset 6.1.0 in a container on `http://127.0.0.1:8517`, with a copy of the made-up data.

1. Put a password of your own into `.secrets/superset_admin` in this folder. The user is `admin`.
2. Run `npm ci` in `platform/access` once, then `./refresh.sh prepare` and `./refresh.sh place` in `superset/`. Run both again, and restart the container, when the data was rebuilt.
3. Run `docker compose up -d`.
4. `superset/prove.py` imports sample bundles and compares each chart with the data service.

`docker compose down` deletes everything made in it; `restart` keeps it. A bundle for partners holds fixed figures on purpose. Don't connect it to the database: that holds every row.
