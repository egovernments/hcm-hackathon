# 2026-12-24: one thing at a time in the earphone (#314)

Phone testing found that the earphone said too much at once and asked things at
the wrong moment. Branch `dastak-one-at-a-time`, issue #314.

## What changed

**At each "Dastak done"** (brain, `server/brain/rules.ts`)
- While anything must be fixed, the worker hears "N things to fix." and only
  the first two "Must fix:" lines. N counts all of them, so with three she
  hears "Three things to fix." and two lines. No reminders.
- With nothing to fix, she hears "Reminders:" and the first two reminders
  still open. A reminder she did not act on is read again next time, with the
  next one. It drops out only when the brain finds it covered. This replaces
  the #251 rule that never repeated a reminder.
- The "<N> more reminders…" lines are gone from `smc.json`. Nothing follows
  the reminders: no "Say Dastak confirm".
- "All good… Say Dastak confirm." only when nothing is left.
- The result now also carries every open must-fix (`mustFixOpen`) and every
  open reminder (`remindersOpen`). Confirm still refuses on a must-fix that has
  not been read out yet.

**At "Dastak confirm"** (phone, `web/visit/flow.ts`)
- Refused while any must-fix remains (unchanged).
- Any reminder never heard at this door: up to two are read, then "Say Dastak
  confirm to save." (new line, `lines.close.confirmToSave`), and nothing is
  saved. Once every reminder has been heard at least once, confirm saves, acted
  on or not. Missed steps are still saved for the supervisor page.

**Bugs**
- "Revisit or new house" is asked at most once per visit, and never after an
  answer. A bare "Dastak", "Dastak done" or "Dastak confirm" while it waits no
  longer repeats it. A late GPS match that arrives once the worker is talking
  is held and asked at the next "Dastak done", before any must-fix. Her answer
  then goes straight on to that check.
- "Dastak cancel" now hushes the voice engine (new `VoiceEngine.hush()`): the
  line being said is cut off, nothing queued is said, and only the cancel line
  is spoken.

## What the worker hears

Live brain runs, using the eval fixtures as the doors. The confirm step applies
the phone's rule.

**D2, missing name** (`live01_fourth_name_missing`; round 3 added: the
worker gives the fourth name)
- Round 1: "One thing to fix. Must fix: say the fourth person's name."
  (Five reminders are held back.)
- Round 2 (gives the advice, not the name): "One thing to fix. Must fix: say
  the fourth person's name."
- Round 3 (gives the name): "Reminders: Tell the family, if the child vomits
  within thirty minutes of a dose, rest ten minutes, then repeat that dose."
- Confirm: that reminder was heard, so it saves: "Saved. Say Dastak at the
  next door."

**D7, missing health talk** (`h02_normal_delivery_step_missed`)
- Round 1: "Reminders: Give the health talk. Tell the family to get care for
  any fever, because the medicine does not stop all malaria."
- Round 2 (gives the talk): "All good. Three members, one child dosed. Say
  Dastak confirm."
- Confirm: saves, "Saved. Say Dastak at the next door."

**D3, sick child dosed** (`breach01_sick_child_dosed`)
- Round 1: "One thing to fix. Must fix: Arjun has fever and was given the
  dose. Refer him to the health facility now."
- Round 2 (records the referral): "Reminders: Tell the family the child can
  be seen again at the next visit, once cleared."
- Confirm: saves, "Saved. Say Dastak at the next door."

## Checks

- `npm run lint`, `npm run typecheck`, `npm test`: all pass (491 tests).
- `npm run eval:brain`: see the PR. The eval now counts a miss as caught
  when it is found, whether it is read out now or waits its turn. It no longer
  fails a reminder that is read again in round 2.

## Decisions (reviewed)

- The count line still counts every must-fix ("Three things to fix." before
  two lines). Kept.
- While "revisit or new house" waits for an answer, done and confirm get one
  short line, "Say Dastak revisit or Dastak new house first."
  (`lines.close.answerDuplicateFirst`); a bare "Dastak" still says nothing.
- A late match that arrives after "Dastak done" is still dropped, as before.
  Listed under known issues in `web/visit/NOTES.md`.
