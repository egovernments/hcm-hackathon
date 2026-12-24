# web/visit

The visit state machine: it joins `web/voice`, `web/camera` and the server into
one hands-free visit. `/` is its page. One tap on **Start** per shift; nothing
after that needs the screen.

```
Start ─► idle ──"Dastak"──► checking ──possible match──► duplicate
          ▲                    │ clear                     │ "new house", or
          │                    ▼                           │ "revisit" (keeps the household id)
          │                  visit ◄───────────────────────┘
          │                    │ "done"
          │                    ▼
          │               analysing ─► reading ─► visit   (again until all clear)
          │                    visit ──"confirm"──► saving ──► idle
          └── "cancel", or "skip" ─► skipping (ask_reason, ask_head) ─► saving
```

| File | What it is |
|---|---|
| `flow.ts` | `VisitFlow`: states, commands, server calls, every spoken line (`SAY`) |
| `heard.ts` | The skip reason and head of household's name, from free speech |
| `main.ts` | Wires the real mic and camera to the flow and the screen |

## Rules it keeps

- Between visits the page is idle: the mic and speech line stay open, but the
  voice engine keeps, shows and reports nothing it hears, and only "Dastak"
  counts; the other six commands are ignored. Each close (a saved confirm, a
  saved skip, cancel) drops the transcript and photos, stops the photo capture
  and the `?log` recording, clears the heard line from the screen, and speaks
  one closing line (`lines.close` in `config/sops/smc.json`). Words said after
  "Dastak" in the same breath belong to the new visit; words before it do not.
- While a visit is open, "Dastak" starts nothing. A visit closes only on
  confirm, skip or cancel. "Revisit or new house" is asked at most once a
  visit, whether or not an answer is recognised (#314, #461). While it waits,
  a bare "Dastak" says nothing (often the earphone's own words heard back).
  The answer counts in a segment with other words, when the engine already
  acted on its "Dastak" from a partial, and when "Dastak" and "new house"
  arrive as two segments; a segment with both answers is the question heard
  back and counts as neither. Done or confirm with no answer recognised goes
  on as a new house and checks the visit; it never asks again.
- The engine can deliver a two-word command as "Dastak" and then the second
  word, after a pause or as two segments (#470). During an open visit a bare
  "Dastak" therefore waits 1.5 s (`commandFollowMs`) before it does anything.
  "done", "confirm", "skip", "cancel", "revisit" or "new house" in that window,
  alone or at the start of the next segment or live partial, counts as the
  whole command; words before it, or a segment naming more than one (the
  earphone's own line heard back), do not. With nothing in 1.5 s it does what a
  bare "Dastak" always did ("Visit still open..."). At the door a bare "Dastak"
  still opens the visit at once, and while "revisit or new house" waits it
  keeps the handling above. The test log lists every command acted on
  (`commands`: command, joined, at); `joined` is true when it was put
  together from a split.
- "Cancel" hushes the voice engine first: the line being said is cut off and
  nothing queued is said; only the cancel line is.
- "Dastak confirm" with an open reminder never heard at this door reads up to
  two of them, then "Say Dastak confirm to save.", and does not save. Once all
  were heard at least once, confirm saves, acted on or not.
- A revisit sends `householdId` with `analyse` and `confirm`; the server adds to
  that household. "Skip" is refused on a revisit, as it would file a new one.
  Before listening it says to check who already had a dose.
- "Dastak confirm" is refused if the latest "Dastak done" did not produce a
  result.
- Opened as `/?log` or `/?log=D1`, the page uploads each saved or skipped visit to
  the test log (see `web/evidence/NOTES.md`). Its `voices` list gives the phone
  voice each spoken line was said in, `{ line, voice }` (#455).
- The duplicate check never stalls a door: no answer within 3 s counts as
  clear. At "Dastak", a position held between doors that is under 10 s old and
  within the 30 m duplicate radius runs the check at once, so the question
  comes straight away (#461); it is used only for the check, and the visit
  saves its own fix. Otherwise "Dastak" waits up to 3 s for a new fix. With
  none by then the visit starts anyway, and the check runs when the fix comes
  (#300). Location off: no held position, as before. A late match asks "revisit or new house" at once
  only if nothing has been said yet; once the worker is talking it is held and
  asked at the next "Dastak done", before any must-fix, and the answer goes
  straight on to that check (#314). A fix that comes after "Dastak done" is
  dropped. The test log records what the check answered (`duplicateCheck`)
  whether it ran on the held position (`duplicateCheckHeldFix`),
  and the question's state (`duplicateQuestion`: asked, askedAt, askedAtDone,
  answered, answer, answeredAt), shown in the Runs tab.
- `analyse` gets the whole transcript, up to 15 frames from all rounds, the
  latest result that named anyone as `previous`, and `remindersHeard`: every
  reminder line heard at this visit, from any result or at confirm.
- The visit's `startedAt` is the "Dastak" that opened it; a revisit or new-house
  answer, the idle state between doors and later rounds never move it. Each
  `analyse` sends the time of its "Dastak done" as `endedAt`; `confirm` sends the
  time of the "Dastak confirm", kept the same on every resend, so the
  supervisor page's visit length runs from "Dastak" to "Dastak confirm".
- `round` is the correction round on `analyse`, and `1` (the campaign cycle,
  which HCM stores) on `confirm`.
- `confirm` and `skip` are resent up to 3 times on a 5xx, a timeout (60 s) or
  no connection. After that the visit stays open and the same command tries
  again.
- While a save is in flight, commands get "Still saving".
- "Cancel" after a save that may have half-written says so, instead of
  "Nothing recorded".
- Camera warnings are held until the worker is not expected to be talking.
  Voice errors are spoken at once.
- Tones: `start` a visit opens; `briefing_done` at "Checking" and after a
  readback; `saved` after a confirm or skip.
- Sounds (#445), each with its own switch (`deps.sounds`, see
  `web/voice/NOTES.md`). `processing`: no "Checking"; the tick runs while the
  state is `analysing` or `saving`, and done, confirm or any command during it
  restart the tick instead of "Still checking/saving". The door check
  (`checking`) keeps its spoken "Still checking". `saved`: the chime is queued
  before "Saved" in place of the `saved` tone. `failed`: a buzz before
  "Couldn't check", the server's "could not process", "Couldn't save" (and its
  retry line), a 422 refusal, "No GPS fix" and every voice error such as
  "Signal lost". All off: the lines and tones are exactly as before.
- `?sounds=off` or `?sounds=on` on the link turns sounds off or back on for
  this phone and is remembered; it can be combined with `?log=`.

## When speech fails

If the phone cannot say a line even after a retry (`web/voice`, "Speaking"), a
low falling tone plays and the line stays on screen under **Said**, large, in
amber, with "Not heard in the earphone. Read it here." The test log lists such
lines as `unheard`. The page asks for the screen lock again if Android drops it.

## Skip

"Dastak skip" waits for 2.5 s of quiet (10 s at most), so words said after the
command count. It asks "Is the house closed, or did they refuse?" if neither
was said, and "Say the head of household's name" if no name was. "I don't know"
is accepted, and HCM then records "Unknown".

## How to run

Part of the static app, served at `/`. `web/` has no build step, so the
compiled `.js` is committed next to each `.ts`. **Edit the `.ts`, rebuild,
commit both.** The root `npm run typecheck` does not cover this folder.

```bash
cd dastak && npm install && npm --prefix web/visit run build
npm run build && npm start
```

`tsconfig.json` builds with `noResolve`, so building here never rewrites
`web/voice` or `web/camera`. The type check is `tsconfig.check.json`.

## How to test

```bash
cd dastak && npm --prefix web/visit test   # this module only
cd dastak && npm test -- visit               # the same, through the root runner
```

The tests sit beside the code they cover: `flow.test.js`, `heard.test.js`.

Type-checks, builds, then drives every path with the voice and camera stubs and
a mocked `fetch`, asserting the exact server calls and spoken lines. No phone,
network or key.

## Status

63 tests pass (7 of them for the sounds, #445), including the confirm route on a revisit and idling after
each kind of close. On 23 Dec 2026 the real page also ran in desktop headless Chrome
with a fake camera, speech service and speech output, against the real
duplicate, confirm and skip routes on the fixture HCM client (`analyse` was
mocked). **Not yet tried on a phone**; the checklist is in
`docs/reports/2026-12-23-s5-visit.md`.

## Soak run

```bash
cd dastak && node web/visit/soak/soak.mjs 30    # minutes; needs Google Chrome
```

Full visits for that long in headless Chrome with `?log=SOAK`. The speech
service, the server's routes, the evidence logger and `speechSynthesis` are
faked (`soak/fakes.js`), so nothing leaves the machine. The fake speech drops
6% of utterances, hangs 3%, and is paused whenever the test-log recorder
starts. It fails if any line was neither played nor marked unheard. Not part of
`npm test`. A second argument runs another copy of `web/`, such as an old
commit's.

## Known issues

- With the tick on, a save that is retried says the retry line (which ends the
  tick) and then waits in silence until a command restarts the tick.

- An open visit is held in memory. Reloading or closing the page loses it;
  there is no offline queue.
- Words said after "all good" are not saved unless "Dastak done" is said again.
- The skip reason and name are matched as English patterns. When in doubt it
  asks, but it can also pick up a wrong name said in passing.
- `previous` is one result, so an advisory gap dropped in round 2 could be read
  again in round 3.
- There is no login: `workerId` is sent empty.
- A second word joined to a split "Dastak" (#470) stays in the transcript, so
  a joined "done" sends the word "done" to `analyse`. Harmless to the brain,
  but visible in the Runs tab.
- A late duplicate match whose GPS fix arrives after "Dastak done" is dropped,
  so that door is never asked "revisit or new house" (#314).
