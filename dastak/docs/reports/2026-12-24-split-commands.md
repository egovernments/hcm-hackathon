# 2026-12-24: "Dastak confirm" heard as "Dastak" + "confirm" (#470)

## The bug

On the phone (Runs tab), after "All good... Say Dastak confirm." the worker said
"Dastak confirm" and the app answered "Visit still open. Say Dastak confirm,
skip or cancel." Nothing was saved.

## Cause

The speech engine delivered "Dastak" on its own, after a short pause or as
its own segment. The app acted on that bare "Dastak" at once ("Visit still
open"). The "confirm" that followed was plain words, not a command, so it was
dropped. #463 fixed this for the "revisit or new house" answer only. Every
other two-word command still failed this way.

## Fix

In `web/visit/flow.ts`:

- During an open visit, a bare "Dastak" now waits up to **1.5 s**
  (`TIMINGS.commandFollowMs`) before it does anything.
- If "done", "confirm", "skip", "cancel", "revisit" or "new house" arrives in
  that window, it counts as the whole command. It can arrive alone, at the
  start of the next segment, or in the live partial. It also counts when the
  segment arrives as "Dastak confirm" because the engine already acted on the
  "Dastak".
- Words before it ("they are done") do not count. Neither does a segment that
  names more than one command ("confirm, skip or cancel", which is the
  earphone's own line heard back).
- If nothing arrives within 1.5 s, the app gives today's reply: "Visit still
  open. Say Dastak confirm, skip or cancel."
- If the engine hears the whole command itself, the wait ends and that command
  is acted on once.
- **At the door (idle), a bare "Dastak" still opens the visit at once**, so the
  duplicate check is not delayed.
- While "revisit or new house" is waiting, the #463 handling is unchanged.

What stays the same: the engine's echo guard (the mic is muted while the
earphone speaks, plus a 300 ms tail), the sounds in `config/tenants/kb.json`
(still on, #449), the voice fix (#460) and the once-only revisit question
(#463).

The `?log=` record now has `commands`: every command acted on during the
visit, as `{ command, joined, at }`. `joined: true` means it was put together
from a split "Dastak" and its second word.

## Tests

New tests in `web/visit/flow.test.js`. The timed ones use the real 1.5 s:

- "Dastak", then "confirm" 0.5 s later: saved, with no "Visit still open". The
  log shows `dastak_confirm` with `joined: true`.
- The same for "done", "skip" and "cancel": each result matches the whole
  command said in one go.
- "Dastak" alone: nothing at 1.3 s, then "Visit still open" by 1.7 s.
- "Dastak", then other words, then "done": not joined; today's reply.
- The engine fired "Dastak" early, then the segment "Dastak confirm": one save.
  A fresh "Dastak confirm" after a bare "Dastak": one save.
- The second word in a live partial is joined.
- The earphone's line heard back ("confirm, skip or cancel") is not a command.
- At the door, a bare "Dastak" starts the visit and its check at once.
- The split "revisit or new house" answer (#463) still counts.

`npm run lint`, `npm run typecheck` and `npm test` (591 pass, 0 fail) all pass.

## What to check on the phone (Sanjana)

Open the visit link with `?log=` and do one visit at each step:

1. Say "Dastak". The visit should start straight away, with no extra delay at
   the door.
2. Talk, then "Dastak done". After "All good... Say Dastak confirm.", say
   "Dastak ... confirm" with a short pause between the words. It should save
   ("Saved. Say Dastak at the next door."), with no "Visit still open".
3. Say "Dastak confirm" normally, in one go. It should save once.
4. In a visit, say "Dastak" and then nothing. "Visit still open..." should come
   about 1.5 s later, not at once.
5. Try "Dastak ... cancel" and "Dastak ... skip" with a pause. Each should act
   as the whole command.
6. In the Runs tab, open the visit. `commands` should list each command, with
   `joined: true` on the ones said with a pause.
7. Check that the sounds still play as before.

## Known issues

- A joined second word stays in the transcript. A joined "done" sends the word
  "done" to `analyse`. This is harmless to the brain but shows in the Runs tab.
- A reply to a bare "Dastak" in a visit now comes 1.5 s later than before.
