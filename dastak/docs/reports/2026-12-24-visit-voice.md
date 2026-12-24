# Visit page speaks in the default accent (#455)

Branch `dastak-visit-voice`.

## The bug
On the Moto, `/voice/voice-test.html` speaks in the en-IN voice, but the visit
page (`/`) speaks in the phone's default accent.

## What was checked
1. **Does the visit page apply `speechVoice`?** Yes. Both pages speak through
   the same code (`browserEnv` in `web/voice/browser.ts`). This is not the cause.
2. **Voice list timing.** This is a cause. The test page waits for Android's
   `voiceschanged` (through `chosenVoice()`) before it speaks. The visit page
   never waited. It asked `getVoices()` at each line, so a line said before
   Android had listed its voices went out in the default voice. Android can
   also answer with an empty list while its speech engine restarts.
3. **The #232 retry.** This is a cause. Every retry used the default voice. With
   the mic and camera running, first tries fail more often on the visit page,
   so those lines were said in the default accent.
4. **Old cached script.** Not found. There is no service worker. Static files are
   served with `max-age=0`, so the phone checks for a new copy on each load. The
   committed `.js` files match their `.ts` sources. A tab left open since before
   #433 still runs the old script until it is reloaded.

## Fix
- `VoiceChooser` (`web/voice/voices.ts`) keeps listening for `voiceschanged`
  and keeps the last voice list the phone gave. The first line waits once, up
  to 3 s, for the list. Later lines never wait.
- Retries use the chosen voice, picked again from the list each time. Only
  after the chosen voice fails twice is there a third try in the default voice.
  With no chosen voice installed, the two default-voice tries from #232 are
  unchanged.
- The `?log=` record has a new `voices` list, `[{ line, voice }]`, with the
  phone voice each spoken line was said in (`phone default` if none was set).
- Sounds (#445) and the #232 watchdog (cancel/resume, 2 s and 15 s limits, the
  unheard tone, "Not heard") are unchanged. The one trade-off: when the chosen
  voice fails twice, a line gets one extra try before it is marked unheard.
  That adds 2 s if the try never starts, or up to 15 s if it starts and stalls.

## Checked
- `npm run lint`, `npm run typecheck` and `npm test` pass (552 pass, 0 fail,
  2 skipped as before).
- New tests: a voice list that arrives late, Android forgetting the list, the
  first-line wait and its 3 s limit, retries in the chosen voice and then the
  default, a fresh voice object on retry, and the voice name in the visit log.
- Soak run, 3 minutes in headless Chrome with stalls faked: 6 visits filed,
  0 lines lost, 0 sounds over speech.

## Not checked
The accent on the Moto. Headless Chrome has no voices to choose from.

## For Sanjana on the Moto
1. Close the Dastak tab, then open `/?log=V1` again, so the new script loads.
2. Do one full visit and save it.
3. In the Runs tab JSON, find `voices`. If it is missing, the phone is still
   running the old script: reload the page. Every entry should name the Indian
   English voice that the test page shows, not `phone default`.
4. Listen to the first line after Start, too. It may start up to 3 s later than
   before the first time, while the phone lists its voices.
5. If some entries say `phone default`, the chosen voice failed twice on those
   lines. Note which lines and send the console's `speech:` codes.
