# 2026-12-23: faster save, and the duplicate check that sometimes stayed quiet (#300)

Two problems from Sanjana's phone testing.

## 1. Saving took about 20 s after "Dastak confirm"

### Before: each HCM call, one after another

A made-up household of 3 people with one dosed child, saved to the sandbox:

| Call | Time |
|---|---|
| look up what is already saved | 0.14 s |
| 3 individuals, household | about 0.07 s each |
| **3 household members** | **7.6 s each** |
| beneficiary, task | 0.15 s, 0.06 s |
| **Whole save** | **23.6 s** |

Three member creates took 22.9 of the 23.6 seconds. A member create takes
about 7 s inside HCM, whatever ids it carries, and the head member doesn't show
up in a search until its create returns. That part is on HCM's side, not ours.

### What changed

The save now runs in rounds. Everything in a round goes at once:

1. the individuals and the household (neither needs the other's id);
2. the head member, alone. HCM refuses any other member until the household
   has a head (`HOUSEHOLD_DOES_NOT_HAVE_A_HEAD`, seen live when all three went
   together);
3. the other members, together;
4. each child's beneficiary and then its task or referral. Children run side
   by side, and each child's own steps stay in order.

What is saved hasn't changed. Every step still checks by `clientReferenceId`
first, keeps its single retry, and keeps its 25 s call timeout inside the 50 s
save budget. A round waits for all its calls to finish, even when one of them
fails, so a resend never races a write that is still in flight. A member
refused because HCM had not yet stored the head now gets the same one retry
after 2 s.

### After

| Call | Time |
|---|---|
| look up | 0.14–0.20 s |
| 3 individuals + household, together | 0.07–0.14 s |
| head member | 7.1 s |
| other 2 members, together | 8.1 s |
| beneficiary, task | 0.14 s, 0.06–0.11 s |
| **Whole save** | **15.7 s** (two runs: 15.77 s, 15.73 s) |

**Not under 10 s.** The floor is two member rounds of about 7 s each, and both
are inside HCM. Getting under 10 s needs one of these:

- HCM's member create gets faster (a question for the organisers), or
- the other members go through `/household/member/v1/bulk/_create`. That
  answers before it validates anything, so a refused member would go unnoticed.
  `specs/SUMMARY.md` advises against it. Not done without a decision.

A skip has one member (about 7 s) and was not re-timed; only its head and
household now go together.

## 2. "Already visited near here" sometimes did not fire

### How the check finds a nearby door

It asks HCM's live household search (`HCM_URL`), scoped to the tenant
boundary, with a radius of 30 m plus the phone's reported accuracy, capped at
60 m. It never read `DATABASE_URL` (the read-only HCM copy) or Dastak's own
record.

### What was ruled out, by measurement on the sandbox

- **Lag:** a household saved a moment ago was found 52–54 ms after the save
  (three runs).
- **The background area scan slowing the check:** the scoped search took
  52–64 ms even during a 5.3 s scan.
- **The radius:** at 11–14 m accuracy the search covers 41–44 m, well over
  30 m. Two readings of one door more than 41–44 m apart would still be missed.

### The likely cause

- **The phone skipped the check when GPS was slow.** Since #248 GPS is off
  between doors, so each "Dastak" starts it cold. If no fix came within 5 s,
  the phone went straight to the visit with no check. It then saved the visit
  with the fix that came later, and the worker heard nothing.
- **Any HCM failure or timeout was a silent "clear".** The phone speaks only a
  match.

Nothing recorded which of these happened at each of her visits, so this is the
likely cause rather than a proven one. Her test-log entries in Drive (`said`
and the GPS accuracy per visit) could confirm it. I did not open them.

### What changed

- **Phone:** if the fix misses the 5 s wait, the visit starts as before and
  the check runs as soon as the fix comes. A match asks "revisit or new house"
  while the worker is still in the first listening turn. After "Dastak done" a
  late answer is dropped.
- **Server:** the check also asks Dastak's own record (team database) for doors
  filed in the last `duplicateRecordHours`, 24 for `kb` in
  `config/tenants/kb.json`, in the same radius and budget. A door Dastak filed
  is found even when HCM's search fails or is slow. With nothing found, "clear"
  still needs HCM's answer. In the live run the record also found the "new
  area" household that HCM's first scoped search cannot see.
- **Tracing:** each check logs
  `duplicate check: status=… hcm=<n|failed> record=<n|failed> ms=…` (no
  position, id or name). The phone's test log carries `duplicateCheck`
  (`clear`, `possible_match`, `no answer`, `no fix`, or `late …`).

## Checks

- `npm run lint`, `npm run typecheck`: pass.
- `npm test`: 477 passed, 0 failed, 2 skipped. New tests:
  - `write.test.ts`: what goes together and what waits; a failed member lets
    the others land; the head-not-stored retry; skip head and household
    together.
  - `duplicate/index.test.ts`: both sources and the log line.
  - `db/visits.test.ts`: nearby doors on SQLite and Postgres.
  - `web/visit/flow.test.js`: late fix with a match, late clear, and a late
    match after "done".
- `npm run test:hcm`: **73 passed, 0 failed**. Three offline duplicate checks
  there test HCM's path alone and now hold the record empty. On a laptop the
  record holds visits earlier runs filed at the test door, which first made
  them fail.
- Live runs used the HCM credentials in the `dastak-speed` worktree's `.env`;
  this worktree has none.

## Open

- Save time: 15.7 s, not under 10 s. It needs a faster HCM member create or a
  decision on the bulk endpoint.
- Confirm the duplicate cause from the new log lines on the next phone test.
