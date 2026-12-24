# 2026-12-24: "Revisit or new house" asked at most once (#461)

## The bug

On the phone, the worker was asked "This household was already visited near
here. Say Dastak revisit or Dastak new house.", answered, had the whole
conversation, and at "Dastak done" was asked the same thing again.

## Cause

Her answer was never recognised, so the visit stayed waiting for it for the
whole conversation. At "Dastak done" the flow then said "Say Dastak revisit or
Dastak new house first.", which is the question again.

There are two ways the answer can be lost in the speech engine:

- The engine acts on a bare "Dastak" from a partial as soon as the partial
  settles (a short pause after "Dastak"). When the segment then commits as
  "Dastak new house", its first command counts as already acted on, so
  "new house" is dropped.
- "Dastak" and "new house" commit as two segments. The second has no
  "Dastak", so it is plain words, not a command.

What was checked and is not a cause:

- **Late GPS (#304/#319):** a late check never runs once the question has been
  asked, and it never resets the answer. It only runs when there was no check
  at the door. The tests below cover it.
- **A second check:** the server runs the duplicate check only on
  `/api/duplicate/check`, which the phone calls once a visit. `analyse` and
  `confirm` never re-check.

## The fix (web/visit/flow.ts only)

- The flow now also reads each heard segment while the question waits. An
  answer counts if the segment contains "Dastak new house" or "Dastak revisit",
  or if it starts with "new house" or "revisit" right after a bare "Dastak". A
  segment holding both answers is the earphone's question heard back, so it
  counts as neither.
- Once asked, the question is never asked again. "Dastak done" or "Dastak
  confirm" with no answer recognised goes on as a **new house** (the same
  fail-open choice as a failed check) and checks the visit. A late match held
  while she talks is still asked at the next "Dastak done", once.
- The `?log=` record has `duplicateQuestion`: `asked`, `askedAt`,
  `askedAtDone`, `answered`, `answer` (`revisit`, `new_house` or `none`) and
  `answeredAt`. It shows in the Runs tab details.

The voice engine and matcher are not changed. Another session is working on
them (dastak-visit-voice).

## Tests

There are 11 new or changed tests in `web/visit/flow.test.js`: the answer in
the same segment, the early-fired "Dastak", the split segments (including
revisit linking the household), no "Dastak" before the answer, the question
heard back, the late match answered at once, the late match held and not
answered, confirm with no answer, and the log record (asked and never asked).
`npm run lint`, `npm run typecheck` and `npm test` all pass.

## Known issues

- The line `answerDuplicateFirst` is no longer spoken. It is still in
  `config/sops/smc.json` and `server/brain/config.ts`; it was left there to
  keep this change small.
- If the answer is not recognised, the visit is saved as a new house. If the
  house was in fact a revisit, that makes a second household in HCM, the same
  as when the duplicate check fails.

## What Sanjana should check on the phone

Use `/?log=` at a door that matches (a `dastak-` test household):

1. Say "Dastak", wait for the question, then say "Dastak new house" in one
   breath. You should hear the start tone, then talk, then "Dastak done". The
   question must not come back.
2. Do it again, but pause after "Dastak" before saying "new house". It should
   be accepted the same way.
3. Do it again, but give no answer: just talk, then say "Dastak done". You
   should hear "Checking", not the question.
4. Say "Dastak revisit" at a match. You should hear "Check who already had a
   dose…", and the saved visit should be on the same household.
5. In the Runs tab, each visit's details should show `duplicateQuestion` with
   the right `asked`, `answer` and times.

## Addition: the check at once, on a warm fix (#461)

The question came late because GPS was switched off between doors (#248), so
the fix started cold at "Dastak" and the check waited for it.

- `web/camera`: one location watch now runs for the whole shift. It is not
  cleared between doors. Only the latest position is held, in memory. Between
  doors it is never emitted, logged, shown or sent: `heldGps()` returns null
  unless a visit is open. A visit's own fix still comes only from positions
  that arrive after its start. If location is denied, the watch and the held
  position are cleared, and each visit asks and warns exactly as before.
- `web/visit`: at "Dastak", a held position that is under 30 s old and within
  30 m (`duplicateRadiusM` in `kb.json`; a test keeps them equal) runs the
  check at once, without waiting for the camera. It is used only for the
  check; the visit saves its own new fix. Otherwise "Dastak" waits up to 3 s
  for a new fix (down from 5 s), then falls back to the late check (#300).
- The `?log=` record gets `duplicateCheckHeldFix` (true when the check ran on
  the held position).

Tests: a fresh fix gives an immediate check (match and clear); a stale or
inaccurate held fix waits for a new one, then falls back to the late check;
location off behaves as before; nothing about position is read, sent, shown
or logged while idle (in the flow and in the camera module).

### Known risks

- A position up to 30 s old can be the previous door, if she walked there
  quickly and GPS updates stalled. The check could then match the household
  just visited. Normally the watch updates about once a second while she
  walks, so the held position is usually seconds old.
- With the screen off between doors, Chrome may pause the watch. The held
  position then goes stale and the 3 s wait applies.
- GPS left on all shift uses more battery.

### More for Sanjana to check

6. Walk to a matching `dastak-` door with the page open, wait a few seconds,
   then say "Dastak". The question should come within about a second, and the
   Runs tab should show `duplicateCheckHeldFix: true`.
7. Lock the screen for a minute between doors, then say "Dastak". The check
   should still run, after up to 3 s.
8. Turn location off for Chrome: you should hear "Location blocked…" at each
   door, as before.
9. Watch the battery over an hour's shift.
