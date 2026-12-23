# server/visit

The three calls the phone makes at a door.

| Route | What it does | Writes? |
|---|---|---|
| `POST /api/visit/analyse` | `VisitCapture` (+ an optional `previous` result) → `VisitResult`, through `brain/`. | no |
| `POST /api/visit/confirm` | `{capture, result}` → HCM records, then Dastak's own record. | **yes** |
| `POST /api/visit/skip` | `SkipRecord` → a closed household, then Dastak's own record. | **yes** |

## Why analyse and confirm are two calls

`analyse` runs when the worker says **"Dastak done"**, and may run several
times — the earphone reads back a gap, the worker fills it, they say "Dastak
done" again and the brain merges the rounds. Nothing is written during any of
that: the result is a *proposal*.

`confirm` runs once, when the worker says **"Dastak confirm"**, and is the
only call in Dastak that writes to a live campaign.

The phone sends back the result it was given, unchanged. There is no voice
path that edits a result, so a modified one would be a different visit; this
module checks the shape and the delivery-line indices and otherwise takes it
as given.

## Order of writes, and why

**HCM first, Dastak's own record second.** If only one of the two can be
written it has to be HCM: that is what the campaign is counted from and what
another team's service can read, while `db/` is a local SQLite file that a
redeploy wipes.

So an HCM failure is a `502` and the visit is not filed, while a failed local
save comes back as `dastakRecordSaved: false` in a `200` and the visit *is*
filed. The phone is told rather than reassured — that flag is the only signal
that the refusal reasons and the SOP check for this door were not kept.

## How strict the parsing is

Stricter than `duplicate/`, deliberately. A malformed duplicate check still
has a useful answer ("go ahead") and returns `200`; a malformed confirm does
not, and writing a half-understood household into a live campaign is worse
than a `400` the phone can retry.

What is rejected: no `visitId`, a `visitId` over 48 characters (the
`clientReferenceId` budget is 64 and `dastak-` plus a per-child suffix eats
into it), no transcript, no `memberCount`, no coordinates, a delivery line
whose `individualIndex` points at nobody, a skip `reason` that is not `closed`
or `refused`.

`confirm` also answers **`422`** and writes nothing, to HCM or locally, when a
gap is `blocking`, `allClear` is not true, or a child with a delivery line has
no age. The age is checked here as well as by the brain, because the dose band
depends on it. The body is `{visitId, error, spoken, blockers[]}`; the phone
should read `spoken` out and wait for another "Dastak done". The log line
carries a count only.

With two engines on (`brain.verify` in the tenant config, see
`server/brain/NOTES.md`), `confirm` then waits for the thorough engine, at most
`brain.verifyWaitMs`. A blocking gap only it saw is one more **`422`**: `spoken`
is the fixed line `lines.visit.oneMore` ("One more thing to fix: ...") around
that gap's fixed line. The phone treats it like any other refused confirm: it
reads the line, and the worker fixes it and says "Dastak done" again. If the
thorough engine failed or did not answer in time, the visit is filed on the
fast result and marked `unverified` in Dastak's record; the response carries
`verification` (`verified`, `unverified`, or null with one engine).

What is *not* rejected: a missing GPS fix, an empty worker id, no frames. A
phone that cannot get a fix must still be able to file a door.

## Nothing here is logged

No frame, no transcript, no credential. Frames carry real faces and
transcripts carry real names, so a request dump would put both in the log. The
one line each route logs is the visit id and a count:
`visit fx-h11 filed: 6 individuals, 3 children (2 delivered, 1 not_due)`.

A failed HCM write answers `502` with `{visitId, error, spoken}`, both lines
reading *"Couldn't save to HCM. Trying again."* The server does not retry after
answering, so **the phone has to resend**, which is safe because record ids
come from the visit id. It should cap the retries: a rejected record will fail
every time.

The log gets the step, HTTP status and HCM error code, never HCM's message,
which quotes its response body. To debug a rejection further, reproduce it with
`npm run test:hcm`.

## How to run

```bash
npm run build && npm start

curl -s -X POST localhost:8080/api/visit/skip \
  -H 'content-type: application/json' \
  -d '{"visitId":"demo-1","lat":12.9716,"lng":77.5946,
       "reason":"closed","spokenReason":"Nobody home","headName":"Fernandes"}' | jq
```

With no HCM credentials this answers from the fixture client and writes
nothing to the sandbox. `analyse` needs `ANTHROPIC_API_KEY`. A failure there
answers `502` with `{visitId, error, spoken}` reading *"Couldn't check the
visit. Say Dastak done again."*, and logs only the step, status and code (a
missing key is `MISSING_API_KEY`) — that is operator misconfiguration,
not a bad door, so it is not hidden behind the brain's safe fallback.

## How to test

```bash
npm run test:hcm
```

Phase C exercises `writeVisit` and `writeSkip` — the whole of what `confirm`
and `skip` do, minus the HTTP — against the real sandbox, with four of S4's
scripted households and a skip. The `422` refusal is tested through the route
with the fixture client, so a regression cannot write to the sandbox.

## Status

**`confirm` and `skip` work end to end against the campaign.** `analyse` is
wired to `brain/` and has been exercised only on its failure paths locally, as
there is no `ANTHROPIC_API_KEY` in this environment.

## Known issues

- **No auth.** These two routes write to a live campaign on behalf of an
  unauthenticated caller. The biggest open hole in the service.
- **`analyse` is not covered by `test:hcm`**, because that suite deliberately
  makes no model calls. `npm run eval:brain` covers the brain itself.
- **A visit is never updated once filed.** A worker who realises at the next
  door that they got a name wrong has no way back; HCM supports `_update` and
  Dastak does not call it. Deliberate for now — the rules for this sandbox
  forbid updating anything — but it is a real gap in the flow.
- **The `previous` round is sent by the phone, not held here.** The server
  keeps no session, so a phone that loses the previous result starts the door
  over.
