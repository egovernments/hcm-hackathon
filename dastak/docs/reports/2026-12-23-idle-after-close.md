# Idle after a visit closes: 23 Dec 2026

Branch `dastak-idle-after-close`, issue #248, PR into `dastak` (not merged).
Before every commit, `npm run lint`, `npm run typecheck` and `npm test` passed.
`npm test` runs 424 tests: 422 pass and the 2 live tests skip.

**Not yet checked on the phone.** Everything below was tested with the stub
voice and camera, and with the real ElevenLabs engine on a fake socket.

## The fault

After a visit closed, the page kept listening as if it were still open:

- The voice engine kept every segment heard between doors in its transcript
  buffer and sent it to the screen ("Heard"). The buffer was cleared at the
  next "Dastak", but the words were held in memory and shown until then.
- With the confidence guard on, a segment heard between doors could wait for
  its scores, then be flushed after "Dastak" had cleared the buffer. It then
  became part of the next visit's transcript, and so reached the server and
  the `?log=` upload. The tests reproduce this.
- The last heard line of the closed visit stayed on the screen.

Photos and the `?log=` audio recording were already stopped and dropped on
every close; the new tests now check that they stay that way.

## What changed

- `web/voice`: `VoiceEngine.idle()`. The mic and the speech line stay open.
  While idling, no word, partial or heard segment gets out, and no command
  but a bare "Dastak". That "Dastak" ends idling with an empty transcript:
  words after it in the same segment start the new visit (and the screen
  shows from "Dastak" on), words before it are dropped. A segment heard
  while idling is never held for its scores.
- `web/visit`: the flow idles before the shift's first "Dastak" and after
  every close (a saved confirm, a saved skip, cancel). It clears the heard
  line and speaks one closing line through the same speech queue as every
  other line (#232's queue and watchdog are untouched). With no visit open,
  the other six commands are now ignored; before, they answered "No visit
  open". Revisit and new house still start the visit and keep its words.
- `config/sops/smc.json`: `lines.close` holds the three closing lines:
  "Saved. Say Dastak at the next door.", and the two cancel lines, each
  ending "Say Dastak at the next door." The page has no build step to read
  the file, so `SAY` in `flow.ts` repeats them and a test keeps them equal.

## Tests added

- After confirm, after skip and after cancel: a sentence with a made-up name
  and "fever", then a stray command, then "Dastak" and a short visit. The
  sentence reaches no server call, test-log entry, screen or buffer; the
  second visit's transcript is only its own words, with one round of photos;
  the camera and the test-log recording are stopped while idle.
- "Ravi Menon has a fever. Dastak, who lives here?" as one segment: the
  visit's transcript is "who lives here?".
- Revisit and new house keep their words.
- Engine: idle drops words, partials and the six other commands; "Dastak"
  from a commit or from a partial keeps only what follows; the
  held-for-scores race.

## What the phone test should check

1. Confirm a visit. Hear "Saved. Say Dastak at the next door." in the
   earphone after the saved tone. Do the same for skip, and for cancel
   ("Visit cancelled. Nothing recorded. Say Dastak at the next door.").
2. Between doors, talk for a minute. The screen's "Heard" stays "—" and the
   state reads "Waiting for the next door". No "Signal lost" appears.
3. Say "Dastak done" or "Dastak confirm" between doors: nothing is said.
4. Say "Dastak, who lives here?" in one breath. "Heard" shows
   "Dastak who lives here?" and the visit starts.
5. With `?log=`: the next visit's upload has only that door's words, photos
   and audio.
6. Leave the phone idle for 10 minutes, then say "Dastak": it is heard
   first time, with no "Signal lost".
7. The closing line is still heard after Android pauses speech (the #232
   recovery).

## Known issues

- Ignoring stray commands between visits means a worker who says "Dastak
  confirm" twice hears nothing the second time. That is as asked.
- Words said during the save (between "Dastak confirm" and the closing line)
  are still kept until the visit closes, then dropped with it.
