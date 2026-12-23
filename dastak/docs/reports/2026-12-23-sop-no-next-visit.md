# SOP: dose wording, next-visit removal, photo evidence (#281)

23 Dec 2026. Branch `sop-no-next-visit`.

## What changed

1. **No SOP line promises a next visit.** `normal.msg_next_visit` deleted;
   `refusal.msg_later` now "say the family can ask at a health facility.";
   `referral.msg_resume` now "tell the family a revisit will be planned.". The
   spec matches.
2. **Outcome line** now "say when {child} has swallowed today's dose, or why
   {child} can't take it." Still blocking. Never said for a child known to be
   sick or feverish: they get "record the referral for {child}, with the
   reason.", added by code if the chosen scenario did not already say it.
3. **Photos as evidence.** A clear photo of the right pack handed over, plus the
   worker asking the family to give the dose, counts as delivered. The watched
   step is partial and the worker hears "Confirm {child} swallowed today's
   dose." Otherwise the blocking line stays.

## Results

| Check | Before | After |
| --- | --- | --- |
| `npm run eval:brain` scenarios and outcomes | 15/15 | 19/19 |
| SOP misses caught | 8/8 | 8/8 |
| Round 2 correct | 7/7 | 7/7 |
| Per-child line fails | 0 | 0 |
| Response time avg / max (round 1) | 6.1 / 7.9 s | 5.7 / 9.0 s |

`npm run lint`, `npm run typecheck` and `npm test` (446 passed, 2 skipped, 0 failed) pass.
The slowest runs are over the 8 s target (round 2 max 9.1 s).

New eval cases: H12 spoken confirmation, H13 photo and "please give him the
dose", H14 nothing said, H15 sick child.

## Repeat runs

| Case | Result |
| --- | --- |
| H8 before the sick-child fix | extra outcome line in 4 of 63 runs |
| H8 on the final build | extra line in 0 of 36 runs (also 0 of 40 just after the fix) |
| H13 with the photo | confirm reminder, no blocking line, 10 of 10 |
| H13 without the photo | blocking outcome line, 10 of 10 |

## Also fixed

Five reminder tests from #250 used `normal.msg_next_visit`; they now use other
steps.

## Limits

- A dose inferred from a photo is filed in HCM as administered even if the
  worker never confirms it, because the reminder does not block.
- "He did not swallow it" in a later round may not undo an inferred dose.
  Cancel and redo the visit.
- H13 uses a drawn pack. No real phone photo or phone visit has been tried.
- A photo cannot say which of two children in the same age band a pack is for.
- In a house with a sick child, the confirm reminder is still spoken for a
  healthy child. It asks for a check, not for a dose.
- The scripted household dialogue in the spec still says "next visit".
