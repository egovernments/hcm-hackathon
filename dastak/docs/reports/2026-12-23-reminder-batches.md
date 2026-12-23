# Reminders two at a time: 23 Dec 2026

Branch `dastak-reminder-batches`, issue #250, PR into `dastak` (not merged).
Before every commit, `npm run lint`, `npm run typecheck` and `npm test` passed.
`npm test` runs 429 tests: 427 pass and the 2 live tests skip. The live brain
eval passes: scenario 15/15, HCM outcome 15/15, mandatory fields 100%,
round 2 7/7.

**Not yet checked on the phone.**

## Where the cut was

`server/brain/rules.ts`, in `toVisitResult`: the reminders were cut to the top
two (`MAX_REMINDERS`), and a flag (`remindersSpoken`) on the result stopped any
reminder being read again for the rest of the visit. The phone only reads what
the brain sends, so the change is all on the server.

## What changed

- The result now carries `remindersHeard`, the reminder lines already read at
  this door. It replaces `remindersSpoken` and rides back as `previous`, as
  that flag did.
- Each "Dastak done", the brain ranks the reminders exactly as before, leaves
  out those already heard, and reads the next two. A reminder that has been
  fixed is simply no longer found. One that was not fixed is not read again,
  so a "Dastak done" with nothing fixed still moves on.
- If more are left, the last line of the read-back is followed by "Three more
  reminders after this." or "One more reminder after this." (new
  `lines.summary.moreOne` / `moreMany` in `config/sops/smc.json`). Then comes
  the usual summary ("All good. … Say Dastak confirm.") when nothing blocks.
- Must-fix lines, the ranking, what is detected and when confirm is allowed
  are unchanged. Every missed step is still in `result.sop`, which is what the
  supervisor page reads, whether or not its reminder was spoken.
- `server/brain/eval.ts`: its round-2 check failed on any reminder in round 2.
  It now fails only if a reminder already read is read again.
- No phone code changed. The page has no copy of these lines to keep in step:
  it speaks what the server sends.

## Tests added (`server/brain/brain.test.ts`)

- Five reminders: heard 2, then 2, then 1 across three "Dastak done" (with
  "Three more…" and "One more…"), nothing on the fourth; each reminder once,
  in the original order; every round all clear.
- A reminder fixed between rounds drops out and the next ones are read.
- Two reminders: no "more" line.
- A must-fix item is read every round alongside each batch.
- Confirm after the first two, through the real route: saved, with all five
  missed steps recorded.

## What the phone test should check

1. A visit that misses five reminder messages (for example the health talk,
   fever advice, not sharing, keeping the blister, next visit date). At the
   first "Dastak done": two reminders, then "Three more reminders after this.",
   then "All good… Say Dastak confirm."
2. Give one piece of the missed advice and say "Dastak done": that one is not
   read; the next two are, then "One more reminder after this." (or none, if
   none are left).
3. Say "Dastak done" without fixing anything: the next two are still read, and
   none of the earlier ones repeat.
4. After all reminders are heard, "Dastak done" says only "All good…".
5. "Dastak confirm" after the first batch saves; the supervisor page shows the
   unheard key messages as missed.
6. A must-fix item (for example a fever question not asked) is read at every
   "Dastak done" until fixed, before the reminders.

## Known issues

- "N more reminders after this" is followed by "All good… Say Dastak confirm."
  Both are true (nothing blocks), but the pair may sound odd; worth hearing on
  the phone.
- A round whose result names nobody is not kept as `previous` by the phone, so
  the reminders read in that round could be read once more in the next.
