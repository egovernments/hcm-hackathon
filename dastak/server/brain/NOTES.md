# server/brain

Claude. Takes a `VisitCapture` (transcript + frames + GPS) and returns a
`VisitResult`: which scenario this door was, whether the SOP was followed,
the household and individuals heard about, the delivery, and the gaps to read
back through the earphone.

`ANTHROPIC_API_KEY` is read here and nowhere else. It never reaches the
browser, never goes in the Dockerfile, and must never be logged — not in an
error message, not in a request dump.

Planned surface:

- `prompt.ts` — build the prompt from the transcript, the frames and the
  tenant's `sopScenarios`.
- `analyse.ts` — call Claude, parse into `VisitResult`.
- `speak.ts` — turn gaps into the short spoken lines the earphone reads out.

## How to run

Nothing to run yet. Will need `ANTHROPIC_API_KEY`.

## How to test

Intended: recorded transcripts and frames in `fixtures/` with the expected
`VisitResult` checked by hand, so prompt changes can be compared without a
live call. A separate, explicitly opt-in live test.

## Status

Empty. The `VisitResult` contract is settled; no prompt and no call yet.

## Known issues

- Scenario detection is only as good as the DRAFT SOPs in
  `config/tenants/kb.json`. Those are placeholders, not a real campaign SOP.
- Latency budget is unestablished: the readback has to happen while the worker
  is still walking to the next door.
- Frames may contain people's faces. They go to Claude for analysis and must
  not be persisted to disk or logged.
