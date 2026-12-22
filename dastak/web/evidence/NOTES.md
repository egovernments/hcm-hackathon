# web/evidence

Test tooling for the phone tests. Every run on a test page is saved to the
team's test log: a Drive folder (photos, audio, transcript) and one row in the
"Runs" tab. The receiver is a Google Apps Script,
`specs/evidence-apps-script.gs`, whose header documents the payload.

The visit app saves nothing here unless opened as `/?log`. Then each saved or
skipped visit uploads by itself: photos, audio, transcript, what Dastak said, and
the result. `/?log=D1` puts `D1` in the Test column. Cancelled visits are never
uploaded. The audio is a second mic stream (opus, 16 kbit/s, cut off under
10 MB); `&record=0` turns it off.

## Pages

| Page | Test numbers | Saves |
|---|---|---|
| `/camera/camera-test.html` | C1–C7 | on Stop: doorway and sampled photos, GPS, errors |
| `/voice/voice-test.html` | V1–V8 | on Stop: recording, transcript, commands, counts |
| `/server-test.html` | S1–S6 | after each button: pass or fail, the response |

Each page asks for tester name, phone model and test number, remembered on the
phone. On the server page the button pressed sets the number.

The camera page has no microphone, so its runs have no audio or transcript.

## What is here

| File | What it does |
|---|---|
| `payload.ts` | `buildPayload`, the one-line summaries |
| `save.ts` | `saveRun`: post, show "Saved" or "Not saved", retry |
| `fields.ts` | the three remembered fields |
| `recorder.ts` | compressed copy of the mic (opus, 16 kbit/s) |
| `server-checks.ts` | the six server checks |
| `sample-visit.ts` | the H1 capture and the sample skip (made-up names) |

## Saving

- The URL comes from `GET /api/evidence/config`, which returns `EVIDENCE_URL`
  or `null`. It is asked for on every attempt, so fixing the server and pressing
  "Try saving again" works.
- Posted as `text/plain`: Apps Script cannot answer a CORS preflight.
- **An unsaved run lives only in the open page.** Nothing is written to the
  phone, since it holds pictures and voices. The browser asks before closing.
- If a save reaches Drive but the reply is lost, retrying makes a second folder
  and row.

## The recording

A second microphone stream with the engine's own settings and preferred mic, so
`web/voice` is untouched. It starts once the engine is listening. A recording
problem never stops a test; it is noted in the run's details. `?record=0` on
the voice page turns it off.

## How to run

Set `EVIDENCE_URL` (the web app's `/exec` address) in `dastak/.env`. Compiled
`.js` is committed next to each `.ts`; edit the `.ts`, rebuild, commit both.

```bash
cd dastak && npm install && npm --prefix web/evidence run build
npm run build && npm start
```

## How to test

```bash
cd dastak && npm --prefix web/evidence test
```

Typechecks, builds, then tests the payload, saving and retry, the recorder, the
server checks and the config route with fakes. **One test is live:** with
`EVIDENCE_URL` set it adds a row and folder (tester "automated test", test
`UNIT`). Skip it with `EVIDENCE_URL= npm --prefix web/evidence test`.

## Known issues

- **Not yet tried on a phone.** In particular, two mic streams at once on
  Android Chrome is unproven there. Compare a voice test with `?record=0`.
- Plugging or unplugging the earphone mid-run may end the recording; it does not
  move to the new mic.
- Anyone who can reach the server can read `EVIDENCE_URL`, and anyone with that
  address can add to the log.
- The Apps Script stores text that looks like a formula as plain text. A changed
  script takes effect only after a new version of the web app is deployed.
