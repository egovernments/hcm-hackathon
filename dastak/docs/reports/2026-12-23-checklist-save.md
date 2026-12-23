# 2026-12-23: Dastak saves the checklist answers it has (#283)

## What changed

- Each child's HCM task now carries the campaign checklist answers in `additionalFields`, under the
  question codes from the campaign's form config. This is where the reference app keeps them (keys
  `ec1`…, `ACTION1`…; values as text: `YES`/`NO`, and `true` for a ticked box). The answers go in
  the same task create request, so there is no extra HCM call.
- Eligibility, for every child with a task (delivered, refused, absent):
  - ec1 comes from `sick`, ec2 from `fever`.
  - ec3 is YES when `spaqRecently` is false and NO when it is true.
  - ec5 comes from `spOrCtx28d` once the brain sends it; it is not in the contract yet, so it is
    left out today.
  - ec4 is saved only when ec3 is NO. But nothing in the visit result answers it, so today it is
    never saved.
- Delivery, for a dosed child: ACTION1 (tablets for days 2 and 3) and ACTION3 (health talk) are
  saved as `true` only when SOP steps `normal.handover` / `normal.health_talk` are covered. ACTION2
  (child card) is never saved.
- A null or unknown answer is never saved.
- The mapping lives in `config/hcm-fields/smc.json` (`save`) and `server/hcm/checklist.ts`. The
  brain, the prompt and `smc.json` are untouched.

## Checks

- Lint, typecheck and `npm test` pass: 449 passed, 2 skipped. There are new unit tests in
  `server/hcm/checklist.test.ts` and one write-path test in `write.test.ts`.
- `npm run test:hcm` (live) now writes made-up visit `s1-smoke-0001-chk` (one dosed child, one
  refused child) and reads both tasks back.
  - The dosed child holds ec1 NO, ec2 NO, ec3 YES, ACTION1 true, ACTION3 true.
  - The refused child holds ec1 NO and ec3 NO; its fever answer was unknown, so it is left out.
  - Run result: 71 passed, 1 failed. The failure is "a failed HCM write tells the phone nothing
    about HCM - the log lost the detail". That check replaces the whole visit write with a stub,
    so this change is not reached; it was not re-run on the base branch. On the first run this new
    check timed out in the sandbox (adding a household member); it passed on the re-run.
- On the HCM check page, the saved answers show ✓.

## Not done / open

- ec4 needs a side-effect answer from the brain; ec5 needs `spOrCtx28d`.
- Values follow the reference app: a ticked box is saved as `true`, not `YES`.

## Follow-up, same PR

- **The failing live check is not caused by this branch.** "A failed HCM write tells the phone
  nothing about HCM" fails the same way on plain `origin/dastak` (f501632), run in a temporary
  worktree. Cause: `/api/visit/confirm` and `/api/visit/skip` now log failures in the house format
  (`step=create household status=400 code=VALIDATION_ERROR`, a timeout as `code=TIMEOUT`;
  `server/log-detail.ts`). The check still expects the older wording (`create household: HTTP 400
  VALIDATION_ERROR`, `secret-host timed out`). The server is right; the check is stale. Left for a
  separate fix.
- **Referred children:** their eligibility answers now go on the referral's `additionalFields`,
  in the referral create request. There is no task and no extra call. The check page reads them
  from there (`referral.additionalFields[ec1]`). Live: visit `s1-smoke-0001-chkr` read back
  ec1 YES, ec2 NO, ec3 YES, with no task.
- **ACTION3** also counts the head-away visit's step "Give the health talk and ask the adult to
  pass it on" (`away.health_talk`).
- Delivery checkboxes stay `true`.
- Reruns: lint, typecheck and `npm test` pass (452 passed, 2 skipped). `npm run test:hcm`: 72
  passed, 1 failed (the stale check above).
