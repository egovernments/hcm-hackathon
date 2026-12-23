# e2e: agent end-to-end tests of the deployed site

Scripted households, played by agents, against the real Dastak at
`https://dastak-spare2.hack.digit.org`. Nobody holds a phone. **This hits live
services (ElevenLabs, the brain, HCM) and must never run in CI**: `run.ts`
refuses when `CI` is set, and the root `npm test` does not include it.

## What is real and what is not

| Part | How |
| --- | --- |
| Visit page `/` | Headless Google Chrome (Playwright, `channel: 'chrome'`), every app script unchanged |
| Microphone | Each line is made with macOS `say` (16 kHz WAV) and played into a WebAudio track that `getUserMedia` returns (`shim.ts`), one line at a time, after the earphone falls silent |
| Transcription, brain, HCM write | Real: ElevenLabs realtime, `/api/visit/analyse`, `/api/visit/confirm`, `/api/visit/skip` |
| Earphone | `speechSynthesis` is replaced: each line is recorded with its time and ends after 55 ms per character. Earphone-only faults (Android pausing speech) are out of scope |
| Camera | Chrome's fake camera plays a drawn doorway with drawn SPAQ packs (`media.ts`), different per job. No photo of a person |
| GPS | Fixed points about 2 km south of the office: three columns about 450 m apart (one per worker), doors 55 m apart, shifted 36 m east each run |
| Requests | The harness adds only `workerId: "agent-e2e"` (the page always sends `""`) and the `dastak-e2e-` prefix on names in confirm and skip bodies (`rewrite.ts`). The prefix cannot be spoken: "Dastak" is the wake word |
| Checks | `/api/debug/hcm-check` and `hcm-raw` (cookie from `CHECK_PASSWORD`), `/api/supervisor/live` and `/day` (`SUPERVISOR_PASSCODE`) |

The two secrets are read at run time from `../../dastak-s1/dastak/.env`
(override with `E2E_ENV_FILE`), first value of a repeated key, and are never
printed or written.

## How to run

```sh
cd dastak/e2e && npm install      # once: Playwright, no browser download (uses Google Chrome)
npm --prefix e2e run e2e          # from dastak/: the full run, 22 visits, 3 phones at once, ~35 min
npm --prefix e2e run e2e -- --only D8,S1 --workers 1
```

Results go to `e2e/out/<run>/` (gitignored): `summary.md` (the results
table), `results.json` (everything heard, sent and checked) and `run.log`.

## How to test the harness

`npm --prefix e2e test` (offline: scenario coverage of every SOP rule, the
request rewriting, the evaluator) and `npm --prefix e2e run typecheck`. The
root `npm run lint` lints these files too.

## Scenarios

`scenarios.ts`: D1 to D10 from Sanjana's test doc, S1 to S4 (one blocking SOP
rule each), A1 to A5 (advisory rules in groups, saying "Dastak done" until
"All good"), I1 to I3 (speech between doors after confirm, skip and cancel
must not reach the next visit). Every rule in `config/sops/smc.json` is
checked against the analyse response (`sop[]` and `gaps[]`); a unit test fails
if a rule is added to the SOP file and no visit checks it.

## Status and known issues

- Supervisor short-visit flag: full visits wait until 125 s after "Dastak"
  before "Dastak done"; the I visits are short on purpose.
- Reminder batching (PR #251): the run records which behaviour it saw and does
  not fail top-two-only reminders.
- Headless Chrome has no wake lock, so the page says "Screen may lock. Keep the
  screen on." at each door; the evaluator ignores those two lines.
