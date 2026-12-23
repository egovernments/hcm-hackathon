# Reminders two at a time: 23 Dec 2026

Branch `dastak-reminder-batches`, issue #250, PR into `dastak` (not merged).
Before every commit, `npm run lint`, `npm run typecheck` and `npm test` passed.
After the review fixes, `npm test` runs 432 tests: 430 pass and the 2 live
tests skip. The live brain eval passes: scenario 15/15, HCM outcome 15/15,
mandatory fields 100%, SOP misses caught 8/8, round 2 7/7.

**Not yet checked on the phone.**

## Where the cut was

`server/brain/rules.ts`, in `toVisitResult`: the reminders were cut to the top
two (`MAX_REMINDERS`), and a flag (`remindersSpoken`) on the result stopped any
reminder being read again for the rest of the visit.

## What changed

- The result carries `remindersHeard`, the reminder lines already read at
  this door, in place of `remindersSpoken`.
- Each "Dastak done", the brain ranks the reminders exactly as before, leaves
  out those already heard, and reads the next two. A fixed reminder is no
  longer found, so it drops out. An unfixed one is not read again, so a
  "Dastak done" with nothing fixed still moves on.
- While reminders remain and nothing must be fixed, the summary is one line:
  "Three more reminders. Say Dastak done to hear them, or Dastak confirm to
  save." ("One more reminder. Say Dastak done to hear it, …" for one).
  "All good… Say Dastak confirm." comes only when nothing must be fixed and
  every reminder has been read.
- When something must be fixed, confirm is refused, so that case keeps
  "Three more reminders after this." after the batch instead of inviting a
  confirm.
- The phone keeps every reminder line any result of the visit reports as
  read, including a result that named nobody, and sends that list as
  `remindersHeard` with each "Dastak done", beside `previous` (still the
  latest result that named anyone). The route passes it to the brain, which
  skips those lines; a "could not process" result hands it back unchanged.
  What the model sees is unchanged. A malformed list is refused with 400.
- All four lines are in `lines.summary` in `config/sops/smc.json`
  (`moreOne`, `moreMany`, `moreOrConfirmOne`, `moreOrConfirmMany`). The phone
  speaks what the server sends, so it holds no copy of them.
- Must-fix lines, the ranking, what is detected and when confirm is allowed
  are unchanged. Every missed step is still in `result.sop`, which the
  supervisor page reads, whether or not its reminder was spoken.
- `server/brain/eval.ts`: the round-2 check now fails only if a reminder
  already read is read again (approved).

## Tests added

- Five reminders: heard 2, then 2, then 1 across three "Dastak done", each
  once and in the original order; the summary says "Three more…", then
  "One more…", then "All good"; nothing on a fourth.
- A reminder fixed between rounds drops out and the next ones are read.
- Two reminders: no "more" line; the summary is "All good".
- A must-fix item is read every round alongside each batch.
- Confirm after the first two, through the real route: saved, with all five
  missed steps recorded.
- A door where no result names anyone reads 2, then the next 2; a "could not
  process" round loses none; the phone sends the list after a nameless and a
  failed result; a malformed list is refused.

## What the phone test should check

1. A visit that misses five key messages (for example the health talk, fever
   advice, not sharing, keeping the blister, next visit date). First "Dastak
   done": two reminders, then "Three more reminders. Say Dastak done to hear
   them, or Dastak confirm to save." No "All good".
2. Give one piece of the missed advice and say "Dastak done": that one is not
   read; the next two are, then "One more reminder…" or "All good…".
3. Say "Dastak done" without fixing anything: the next two are read, none of
   the earlier ones repeat.
4. Once every reminder is heard, "Dastak done" says "All good… Say Dastak
   confirm."
5. "Dastak confirm" after the first batch saves; the supervisor page shows
   the unheard key messages as missed.
6. With a must-fix item open, it is read every round before the reminders,
   followed by "N more reminders after this." if more are left.

## Known issues

None found beyond what the phone check covers.
