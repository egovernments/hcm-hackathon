# Supervisor page and end-of-visit fixes: 23 Dec 2026

Branch `dastak-supervisor-fixes`, issue #298, PR into `dastak` (not merged).
These are four bugs from phone testing. HCM saving and the duplicate check
were not changed in code; another session is working on those.

Before every commit, `npm run lint`, `npm run typecheck` and `npm test`
passed. The live brain eval passes after the brain change: scenario 19/19,
mandatory fields 100%, names 100%, SOP misses caught 11/11, round 2 7/7.
Response time averages 5.9 s. The slowest call took 9.2 s, over the 8 s
target; that was already known in `server/brain/NOTES.md`.

**Not yet checked on the phone.**

## 1. Visit length too short

**Cause.** The phone set `startedAt` at the "Dastak" that opened the visit,
which is correct. But `endedAt` was set at each "Dastak done", and confirm
sent the capture from the last "done" unchanged. The supervisor page measured
from "Dastak" to the last "done" and left out the readback and anything said
after it. A visit timed at over 2 minutes showed as 1.8 and was flagged short.

**Checked, not the cause.** The idle state between doors (`voice.idle()`)
clears only the transcript, never the visit's times. A revisit or new-house
answer calls `begin()`, which does not touch `startedAt`. The server keeps
the earliest start and the latest end across analyse and confirm.

**Fix.** `web/visit/flow.ts` sends `endedAt` as the time of the "Dastak
confirm". A resend after a failed save keeps that same time. The visit now
runs from "Dastak" to "Dastak confirm".

**Side effect.** HCM receives `capture.endedAt` as the task's
`actualEndDate` and the household's `dateOfRegistration`. That value is now
the confirm time instead of the last "done", which is seconds to a minute
later. The HCM code is unchanged.

**Assumption.** If the duplicate check asks "revisit or new house", the time
spent answering counts as part of the visit. The start stays at the "Dastak".

## 2. Children numbered by household position

The supervisor page used the child's index in the household, so the only
child of Suresh, Lakshmi and Arjun showed as "Child 3". Cards and flag words
now count children only and give the total: "Child 1 of 1 (12-59 months)".
Children are ordered as in the household. Still no names.

## 3. "No pack seen" flag when the pack was shown

The flag fired whenever the brain had not named the pack's product. That
happened even when the worker showed the pack and the dose was recorded.
The flag now uses the brain's own evidence for the dose. It fires only when
the pack was not named **and** none of these steps is covered or partial:

- "dose watched" (`normal.watch_dose`, `away.watch_dose`);
- "tablets handed over" (`normal.handover`).

Covered means the worker said it. Partial on "dose watched" means a clear
photo of the pack being handed over. The step ids are in
`config/supervisor-flags.json` (`rules.no_pack_seen.evidenceSteps`). A test
checks that each one is a real SOP step. Older stored visits benefit too,
because flags are worked out when the page is read.

**Limit.** The SOP steps are recorded for the whole visit, not for each
child. In a household with two dosed children, evidence for one child clears
the flag for both.

## 4. "Hold the packs up to the camera" at the end of a visit

The brain added this reminder when the photos showed no pack clearly. The
brain only runs at "Dastak done", after the pack has been handed over, so the
reminder could not help. The reminder and its line in `smc.json` are gone.
The model still reports `ph.u` ("photos unclear"), and nothing reads it now.
The supervisor page never used it, so nothing is lost there. The prompt is
unchanged, so the eval is not affected.

## Tests added

- Visit: the times sent with each analyse and with confirm, through a revisit
  answer and two rounds; a resent confirm keeps its time.
- Supervisor: "Child 1 of 1" for an only child at household index 2; "2 of 2"
  ordering; the card's `number` and `of`.
- Supervisor: "no pack seen" is cleared by each kind of evidence and fires
  with none. The config refuses an empty `evidenceSteps`.
- Brain: unclear photos give no spoken line.

