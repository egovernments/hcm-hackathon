# Report writer

Turns a campaign's figures into a document worth reading: a one-page brief for the Minister, a district action report, an
end-of-campaign review, or a dashboard as a document. English and French. PDF, and Word through the export service.

All data shown today is made up.

## Why it is built this way

An AI that writes reports freely makes up reasons, mixes a day's target with the campaign's, and calls 89% "surpassed".
Here fixed rules write the text and a separate checker reads it. A person approves before anything is shared.

| Step | What it does | Where |
|---|---|---|
| Brief | Who reads it, which campaign, area and dates. Dates are always a from-to range | `writer/types.py` |
| Gather | Asks the data service (8535) for approved measures, as the person the report is for | `writer/gather.py`, `data.py` |
| Find | Picks what matters, by fixed rules, with the evidence | `writer/find.py` |
| Outline | Orders it for that reader | `writer/outline.py` |
| Write | Sentences that hold references such as `{{fact:target}}`, never digits | `writer/write.py`, `phrases.py` |
| Check | Recounts every figure and tests the claims it recognises. A failure can't be overruled by the writer | `writer/checkers/`, `claims/` |
| Lay out | Draws the pages with Typst | `writer/layout.py`, `designs/` |
| Look | Reads the finished pages: cut-off text, overlaps, empty pages, stray numbers. Then fixes and draws again | `writer/look.py`, `fix.py` |

Dates follow `app/catalogue/ranges.mjs`: results are added up over the chosen days and held against the target for those days. What is
known only for a whole cycle, such as supplies and phones that never synced, shows the cycle that holds the last day, and says so.
Households never visited are known for the whole campaign only: a report on one cycle says "over the whole campaign", and one on some days leaves
them out. `writer/checkers/when.py` stops any sentence or heading that shows a wider figure without saying so, in both languages.
A partner's figures aren't split by day: dates inside one cycle give that whole cycle, all other dates the whole campaign, and the report says which.

With no records for the chosen dates there is no document, only "No records yet for 3 July 2030" and the date of the last records.

## Sentences a person writes, and who reads what

- A sentence a person types is never blocked because the checker can't confirm it. It's marked "Not checked" in the document.
- It's stopped for one of four reasons, and the page says which: a figure in it contradicts the data, it holds a figure this reader may
  not have, it accuses a worker, or it points at one worker.
- The document says only that the figures were asked for again. The sentences no checker confirmed are listed for the person who approves.

## Better wording, from a model

The rules' text is always shown first. "Improve the wording" asks Claude Opus 5.6 for better words, sentence by sentence. Each offer is
checked alone in its place, and a person takes or refuses it. Agents and scheduled runs can't ask for it.

- The writer works fully without a model. Leave `WRITER_MODEL` out to switch it off.
- The daily limit is `WRITER_DAILY_USD` (5 dollars), kept in code and counted before each call.
- The writer works with the made-up data only. It refuses any data service it doesn't know (`LensSource` in `writer/data.py`).
- Claude Opus 5.6 needs 30-day data retention. If it declines a request, the API may pass it to another Claude model (`fallbacks`).

## Run

    uv venv -p 3.12 .venv && uv pip install -p .venv -r requirements.txt
    (restart the service hack-writer)          # http://127.0.0.1:8527 for people, through the front door (platform/door)
    curl http://127.0.0.1:8527/healthz          # programs on this machine use this address; the other one asks for a sign-in

`hack-writer.service` belongs in `~/.config/systemd/user/`. The front door adds its own file beside it (`hack-writer.service.d/door.conf`); leave that one alone. The model key comes from `sx` when the service starts and is never stored here.

### Who opened what

No report is ever deleted to make room (`WRITER_KEEP` is only for the evaluation's own folders). Tests remove what they made, and only that.

Each run keeps whose rights its figures were asked with: `asked_as` and `checked_as` in `run.json` (role, username, places, signed in or made-up role).
Runs made before 17:40 on 22 December 2026 don't have it. A partner version whose questions would go out as anyone else stops first.

`state/access/` holds one file a day: time, person id, tenant, signed in or made-up role, report, and what was done (list, open, download,
start, change, approve, refused). No names, no figures, not in git, deleted after 30 days. Someone doing the same thing again within a minute
is one line; every download has its own. While roles are made up, the id is the made-up user name.

### Only a real sign-in

`WRITER_SIGN_IN=token` makes the made-up roles (headers `X-Demo-Role` and `X-Demo-Person`, cookie `writer_as`) mean nothing. The page then has
its own Keycloak sign-in, and `WRITER_ADDRESS` is where people open it. Off today. Someone signed in can only make documents for themselves.
The trusted sign-ins and the library of `platform/identity` are read once, so a change there needs a restart. `./rehearse` makes and runs a
copy that works this way, with no model.

`state/keys/export.key` (mode 600, not in git) shows the export service that a finished document comes from here.

Every step is also an API call (`POST /api/steps/{gather|find|outline|write|check}`) and there is an MCP server at `/mcp`. Neither can approve.

## Test

    .venv/bin/python -m unittest tests.test_writer        # no model, no cost, 3 to 5 minutes
    .venv/bin/python eval/run.py       # 40 cases, about 2 minutes; the live-* ones need the data service
    .venv/bin/python -u eval/sweep.py                     # the text of 102 reports, every kind with every kind of time, about 2 minutes
    .venv/bin/python tests/live_check.py                  # three reports on the running service, removed again afterwards
    claims/release.sh                                     # the shared sentence checker: tests, then a numbered read-only copy

## Limits

- The checker doesn't catch every wrong rank ("the second lowest" for the lowest place). Whoever approves compares ranks with the table.
- The evaluation set was written here and the rules were tuned on it. Its score finds broken reports. It can't tell whether one reads well.
- French needs a check by a native speaker. Every French page says so.
- People are simulated with demo headers. Signed tokens are accepted, and the page's own sign-in is built but off (`WRITER_SIGN_IN`).
- No report for a single ward.
- The Word file was looked at in LibreOffice, not in Word itself.
- Partner documents lack some counts, because the partner data does not hold them (treatments given where no target is set, for one).
- For a partner, an empty answer means the figure is kept back ("not shown"). Only a record count that is really 0 reads "No records".
- If a place has no records in the last cycle, a partner version can't say how much of a fall comes from that: partners don't get that figure.
- Figures come from the data service. A few sums made for one sentence have no measure in the pack, so the writer makes them from the service's counts: the result without the lowest district, the result counting only places with records, a district's share of the gap, and days compared. Where the pack has the measure, the writer's own sum is only a check.
- The figures show what happened and where, never why.
- A live report takes 10 to 30 seconds, most of it asking for figures.
