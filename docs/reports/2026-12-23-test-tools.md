# Test tools for the phone tests

23 Dec 2026 · branch `s6-test-tools`, not pushed

## What was built

| Part | Where |
|---|---|
| Evidence client: payload, save and retry, fields, recorder | `dastak/web/evidence/` |
| `GET /api/evidence/config` | `dastak/server/evidence/route.ts` |
| Camera and voice pages save on Stop | `camera-test.html`, `voice-test.html` |
| Six-button server test page | `dastak/web/server-test.html` |

`camera/*.ts`, `voice/*.ts`, `contracts/` and `config/` are unchanged.

## Before testing on a phone

1. Add `EVIDENCE_URL=` to `dastak/.env` **on the sandbox server**, then
   `git pull` and `hack-deploy dastak --env-file .env`. This needs the branch
   merged and pushed first.
2. Open `/server-test.html`, `/camera/camera-test.html` or
   `/voice/voice-test.html` over HTTPS.
3. Fill in name, phone and test number.

## Test results

| Check | Result |
|---|---|
| `npm --prefix web/evidence test`, with the live test | 22 pass |
| `web/camera`, `web/voice`, `web/visit` tests | 21, 29 and 33 pass |
| Brain tests, run by file | 17 pass |
| Root `typecheck` | clean |

Headless Chrome on this laptop, fake camera and mic (one-off script, not
committed):

| Run | Result |
|---|---|
| All three pages, fixture HCM client, stand-in logger | every run arrived; a failed save was resent; no preflight |
| Voice page, synthetic speech through ElevenLabs, recording on | Dastak, done and confirm heard; transcript right |
| S1, S3, S4 from the browser to the real Apps Script | three rows saved |
| S4, live Claude call | pass, 6.4 s |

**Not verified:**

- A phone, and so: the recording beside the voice engine on Android, real GPS,
  and the page layout on a small screen.
- **S1, S2, S3, S5 and S6 against the real sandbox.** This laptop's `.env` has
  no HCM or database values. S1 and S3 fail here for that reason; S2, S5 and S6
  passed only on the fixture client. No sandbox record was written.
- That the test household at 12.933, 77.6245 exists (S3 depends on it).

## Rows I added to the test log

One "automated test / UNIT" row from the live test, and three "automated check"
rows (S1 FAIL, S3 FAIL, S4 PASS) from the browser run. All can be deleted.

## Choices I made (please check)

1. **Pass rules not in the task.** S2 passes if the check ran, whether it said
   clear or possible match; "Couldn't check" is a fail. S4 and S5 are tied: S5
   is disabled until S4 passes.
2. **S5 and S6 location.** Both use the H1 fixture's GPS (12.9352, 77.6245),
   not the phone's, so test households do not pile up where the tester is.
3. **Sample visit times** are stamped now, so the record shows today.
4. **Camera runs have no audio or transcript.** That page has no microphone.
5. **The doorway photo** is saved first, ahead of the sampled frames.
6. **Stub voice runs** (`?stub`) are saved too, marked "STUB".
7. **The Apps Script is not committed here.** It is an untracked file in the
   main checkout; `NOTES.md` refers to it as `specs/evidence-apps-script.gs`.

## Risks to decide on

- **Photos and voices now leave the phone for a Drive folder.** The camera
  module's notes said frames are never stored; the test page is now an
  exception. Test with consenting people and made-up names, and check who can
  open the folder.
- **The log accepts anything from anyone who has the address,** and the new
  route gives the address to anyone who can reach the server. Turn the web app
  deployment off after testing.
- **Formula injection:** the Apps Script appends text unescaped, so a value
  starting with `=` runs as a formula. Worth fixing in the script.

## Found on the way

`npm run test:brain` runs none of the 17 brain tests on Node 24: it passes a
folder to `node --test`. Not changed; `node --test dist/server/brain/*.test.js`
runs them.
