# Confirm timeouts and resends: 23 Dec 2026

Branch `dastak-confirm-fix`, issue #154, two code commits and this report.
Before each commit, `npm run lint`, `npm run typecheck` and `npm test` passed:
170 tests pass, 0 fail, and 2 live tests skip. The first commit was also checked
on its own in a clean worktree, where 163 tests pass.

## The problem

Two saves of one visit failed (the user id and HCM host are left out):

```
visit srv-mxzquyql-d6dd9 could not be filed to HCM: add household member: <HCM host> timed out
visit srv-mxzquyql-d6dd9 could not be filed to HCM: create household: HTTP 400 An unhandled exception occurred on the server
```

1. **The confirm ran past the phone's 60 s wait.** Every HCM call already had
   its own timeout, but it was 60 s: as long as the phone's whole wait. A
   timed-out write was also retried once. One stuck member write could hold a
   confirm for about two minutes.
2. **The resend stopped at the household.** A second create of an existing
   household does not answer `DUPLICATE_ENTITY`, so the code did not read it
   as "already there". It answers a 400 "unhandled exception".

## What changed

1. `hcm: per-call timeouts and a 50 s budget for each save (#154)`.
   - Each create gets 25 s and each search 10 s (`http.ts`).
   - One confirm or skip gets 50 s for all its calls together
     (`SAVE_BUDGET_MS` in `live.ts`). Each call's timeout is cut to the time
     left, and once the budget is spent the next call fails without being sent.
   - Tests: `server/hcm/http.test.ts`, including a write that hangs until
     it is aborted.
2. `hcm: resend continues from the first record not yet saved (#154)`.
   - `writeVisit` and `writeSkip` first call `findVisit`, which now also
     searches members by `clientReferenceId`. Records already in HCM are
     reused with their real ids, and the save continues from the first missing
     record.
   - If a create fails, the save looks once more before giving up. If the
     lookup itself fails, every step is sent as before, and the receipt
     notes say so.
   - Tests: `server/hcm/write.test.ts`. It covers the logged case (household
     and first member saved, second member stuck), a fully saved resend, a
     write that landed late, a failed lookup, and a skip resend.
   - `server/hcm/NOTES.md` updated: resends, and the timeouts under known
     issues.

## Live check

`npm run test:hcm` against the sandbox, with made-up names and `dastak-`
records only.

- **First run: 67 passed, 0 failed.** The test visits already existed from an
  earlier run, so each first write in this run was a resend through the new
  path. Every visit and the skip went through, nothing was duplicated, and the
  household 400 did not recur.
- **Member search:** a direct probe confirmed it.
  - `/household/member/v1/_search` by `clientReferenceId` answers under
    `HouseholdMembers`.
  - It found all 6 members of the six-person visit (`h11`) and the one member
    of the skip (`h12`), each with an id.
- **Gap found and fixed:** the smoke test's "written twice creates nothing
  new" check did not compare members. It now does, and checks that every
  member is found by reference.
- **Second run: 67 passed, 0 failed.** Each re-sent visit reports its member
  count unchanged.

## Open

- The 25 s, 10 s and 50 s values are set against the phone's 60 s save wait
  (`web/visit/flow.ts`). If that wait changes, `SAVE_BUDGET_MS` should change
  with it.
- A save that runs out of budget answers 502, and the phone resends. That
  resend now continues where the first stopped, so a cold sandbox may need two
  or three resends to finish a large household, where before it could not
  finish at all.
