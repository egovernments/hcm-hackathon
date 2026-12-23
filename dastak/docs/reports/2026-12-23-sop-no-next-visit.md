# SOP: single-dose wording (no next visit)

23 Dec 2026. Branch `sop-no-next-visit`, from `origin/dastak` at `9d447fd`.

**Status: stopped before push. No PR, so no CI run.** Extra runs of H8 showed a
blocking line that the old wording did not produce.

## The three changes

| Message | Change |
| --- | --- |
| `normal.msg_next_visit` | Deleted |
| `refusal.msg_later` | item "The family can ask at a health facility"; spoken "say the family can ask at a health facility." |
| `referral.msg_resume` | item "A revisit will be planned"; spoken "tell the family a revisit will be planned." |

`specs/smc-scenarios.md` matches. No fixture or test named `msg_next_visit`, so
none changed.

## Results

| Check | Before | After |
| --- | --- | --- |
| `smc.json` parses | yes | yes |
| `npm run test:brain` | 84/84 | 84/84 |
| `npm run eval:brain` scenarios and outcomes | 15/15 | 15/15 |
| SOP misses caught | 8/8 | 8/8 |
| Round 2 correct | 7/7 | 7/7 |
| Per-child line fails | 0 | 0 |
| Response time avg / max (round 1) | 6146 / 7857 ms | 5610 / 8033 ms |

`npm run lint`, `npm run typecheck` and `npm test` (422 passed, 2 skipped, 0
failed) passed after the change.

## The blocking difference (H8, round 1)

Extra line: "Must fix: say if Meera was given today's dose, or why not."

| SOP | Runs with the extra line |
| --- | --- |
| Old | 0 of 60 |
| New | 4 of 63 |

- The eval run itself passed: H8 does not check the full list of blocking lines.
- The visit is blocked either way, on the missing referral. In the 3 round 2
  runs under each wording, the visit cleared.
- The counts are small. This could still be model variation (about a 6% chance
  of all 4 landing on one side).
- Assumption, not tested: the step descriptions go to the model, and the old
  `msg_resume` text mentioned the dose and the child being cleared.

## Reminders heard (H3, H4, H7, H8; three runs each)

- H3, H4, H7: same lines before and after. No new reminder.
- H8: the existing reminder now reads "Tell the family a revisit will be
  planned." (was "Tell the family the child can be seen again at the next visit,
  once cleared.").

## Not changed

The scripted households in the spec (H3 and H4 worker dialogue) and some fixture
transcripts still say "next visit". That is what a worker says, not an SOP line.
