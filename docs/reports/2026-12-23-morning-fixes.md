# Morning fixes

23 Dec 2026 · branch `dastak-morning-fixes`, into `dastak` by PR · issues #100–#107

## What changed

| Fix | Change |
|---|---|
| "Reminder" heard twice | The four check lines lost their own "Reminder:" prefix |
| Pack handed over | New optional `DeliveryLine.packGiven`; HCM and Dastak's record use it when the pack was heard or seen |
| Revisit dose line | "Check who already had a dose before giving any." before listening |
| Dropped referral | Written for an already dosed child; vomiting and reaction referrals are no longer erased by the brain |
| Old result filed | After a failed "Dastak done", confirm is refused: "Say Dastak done again first." |
| Visit evidence | `/?log=D1` uploads each saved or skipped visit with audio (under 10 MB), test `D1` |
| Camera warnings | "Say Dastak again." is now "Carry on without photos." |
| Sheet formula guard | `specs/evidence-apps-script.gs`, now committed |

## To do before testing

1. Paste the Apps Script into the sheet's editor, then Deploy > Manage
   deployments > edit > New version. This keeps the same address.
2. Merge the PR, `git pull` on the sandbox and redeploy.

## Test results

Brain 42, visit 42, camera 21, voice 29 pass; evidence 22 pass, live test
skipped. Root `typecheck` clean. The formula guard passed against stubbed
Google services. `/?log=D1` ran in headless Chrome with a fake voice, camera,
microphone and logger.

**Not verified:** a phone, the live sandbox, the live AI (`eval:brain`), the
deployed Apps Script. In particular, the second mic stream for audio is
unproven on Android; `&record=0` turns it off.

## Choices to check

- `contracts/` changed (`packGiven`), approved by Tahera.
- The revisit line, the "done again" line and the camera warnings sit in code
  beside the other such lines, not in `smc.json`.
- "Could not process" counts as a failed "Dastak done".

## Still open

- A referral on a refused or absent child gets a task but no referral record.
- `specs/smc-scenarios.md` H13 still says a revisit ends with "already
  delivered".
- The Apps Script holds the Drive folder and Sheet IDs. Check that neither is
  shared by link.
