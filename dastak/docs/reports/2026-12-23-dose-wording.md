# Dose wording, next visit and photo evidence: 23 Dec 2026

Branch `dastak-dose-wording`, issue #276, PR into `dastak` (not merged).
Three fixes from Sanjana's D1 runs. Before every commit, `npm run lint`,
`npm run typecheck` and `npm test` passed (434 tests pass, 2 live tests
skip). The live brain eval passes: 18/18 scenarios and HCM outcomes (the 15
existing plus 3 new), fields and names 100%, SOP misses 10/10, round 2 7/7,
avg 6.0 s, max 8.7 s.

**Not yet checked on the phone.**

## What changed

1. **Outcome line.** `lines.fields.outcome` in `config/sops/smc.json` now
   reads "say when {child} has swallowed today's dose, or why {child} can't
   take it." It is still blocking. The unit test and the `live02` eval
   keyword that quoted the old line follow.
2. **No next-visit reminder.** The `normal.msg_next_visit` step ("Say the
   next visit date") is gone from the SMC SOP. The prompt lists steps from
   the file, so it is no longer checked or spoken. Reminder tests that named
   it now use other advisory steps, and a phone test's placeholder line no
   longer mentions it.
3. **Photo evidence for the dose.** A child counts as delivered when the
   photos clearly show the right pack being handed over for that child and
   the worker asks for the dose to be given ("please give him the dose").
   Then there is no blocking outcome line. "Dose watched" is marked partial,
   and the worker hears a reminder, not a must-fix: "Confirm {child}
   swallowed today's dose." The line is the step's new `partialSpoken` in
   `smc.json`. A partial advisory step with no `partialSpoken` stays silent,
   as before. With no clear photo and no words, the blocking line from point
   1 stays.

## Eval cases added

- `dose01_spoken_confirmation`: "she has swallowed it". Delivered, all
  clear, no outcome line, no confirm reminder.
- `dose02_photo_handover`: a synthetic drawing of a SPAQ 2 pack handed
  over, plus "please give him the dose". Delivered, all clear, reminder
  "Confirm Ravi swallowed today's dose."
- `dose03_nothing_said_no_photo`: a doorway drawing, no dose said. No
  delivery line; must fix "say when Nisha has swallowed today's dose, or why
  Nisha can't take it."

Control run, not in the eval: `dose02` without its photo still gets the
blocking line, so the words alone are not enough.

## Known issues

- With two dosed children, the confirm reminder names both, because
  "dose watched" is one step per household.
- The photo rule was tested with a drawing, not a real phone photo of a
  handover.
- `specs/smc-scenarios.md` still lists "Next visit date" among the normal
  delivery messages. Left unchanged, as this task was limited to the SOP
  file, the prompt and the tests.
