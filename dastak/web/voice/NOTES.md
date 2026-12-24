# web/voice

Ears and mouth. Speech recognition in (ElevenLabs realtime speech-to-text),
speech synthesis out (the phone's own `speechSynthesis`, through the earphone).

ElevenLabs was chosen on 22 Dec 2026 from an indoor test: 140/140 commands
right, against 64/93 for Chrome Web Speech.

**Audio from the doorstep leaves the phone.** Everything the mic hears while
listening goes to ElevenLabs.

## For M6

```js
import { createVoice } from '/voice/index.js';   // or new StubVoiceEngine()

const voice = createVoice();
voice.on('command', (command) => { /* `Command` from contracts */ });
voice.on('transcript', (text) => { /* everything kept, command words removed */ });
voice.on('error', (sentence) => voice.speak(sentence));

startButton.onclick = () => voice.start();   // once per shift, from a tap
voice.idle();                                // when a visit closes, and before start()
voice.clearTranscript();                     // at "dastak"
capture.transcript = voice.transcript;       // at "dastak done"
await voice.speak(result.summarySpoken);
voice.playTone('start');                     // 'start' | 'briefing_done' | 'saved'
voice.on('said', ({ text, heard }) => {});   // after each speak(); heard false = the tone played
voice.cue('failed');                         // 'processing' | 'saved' | 'failed', queued with the lines (#445)
voice.startTicking();                        // processing tick; any line, cue, hush or stop ends it
voice.hush();                                // cut off the line being said, drop the queue
voice.stop();                                // end of shift
```

- `start()` needs one tap: Chrome will not open audio or speech without it.
  Nothing in a visit needs one.
- `start()` resolves `false` for a blocked microphone (it gives up) or a failed
  first connection (it keeps retrying). The `error` event says which.
- The engine does not speak errors or play tones by itself.
- Text spoken before a command in the same segment arrives before the command,
  and text after it arrives after, so `clearTranscript()` inside the `dastak`
  handler keeps what follows.
- `idle()` is for between visits. The mic and the line stay open, but no
  word, `partial` or `heard` gets out and no command but a bare `dastak`.
  That `dastak` ends idling with an empty transcript: words after it in the
  same segment are kept (and `heard` starts at "Dastak"), words before it are
  lost. While idling, a segment is never held back waiting for its scores, so
  it cannot reach the next visit late. `idling` says which mode it is in.
- Extra events beyond the basic three: `partial` and `heard` (raw text, for the
  test page) and `status` (`connecting`, `listening`, `reconnecting`,
  `stopped`).

## Commands

`Dastak`, then nothing, `done`, `revisit`, `new house`, `skip`, `confirm` or
`cancel`. Accepted mishearings are all at the top of `matcher.ts`. "the stuck"
and "dust duck" are ordinary English, so they count only when said on their
own.

Commands are acted on from the partial (not yet committed) text, so the beep
does not wait for the server to end the segment (`settledCommands` in
`matcher.ts`):

- A command with its ending (`Dastak done`) fires at once.
- A bare `Dastak` could still become `Dastak done`, so it fires after two more
  words or once the partial has sat unchanged for 0.8 s (`SETTLE_MS`).
- "the stuck" and "dust duck" wait for the commit, which tells whether they
  were said alone.
- The commit then skips the commands already acted on.

The earphone's inline button (media key) repeats the last command.

## Speaking

`speaker.ts`. Messages go out one at a time, sentence by sentence. Each
sentence is watched (`sayWatched`):
- Before every utterance, `speechSynthesis.cancel()` then `resume()`. Chrome on
  Android can leave speech stuck, or paused after another stream takes audio
  focus; `cancel()` alone does not undo a pause.
- Not started in 2 s (`START_MS`) or not ended in 15 s (`END_MS`, longer for a
  very long sentence): cancelled and tried again. The retry uses the chosen
  voice again, picked afresh from the voice list in case the old voice object
  went stale. Only after the chosen voice has failed twice is there a third try
  in the phone's default voice (#455). With no chosen voice there are two tries,
  both in the default voice, as before.
- All tries failed: the rest of the message is dropped and the `unheard` tone
  (low, falling) plays. The visit page shows the line marked "Not heard".
- Every message is reported on the `said` event, `{ text, heard, voice }`;
  `voice` is the phone voice's name (`phone default` when none was set).
- The console gets `speech: <outcome> <codes>` (`no-start`, `no-end`,
  `error:<code>`), never the words.

Soak run in headless Chrome, with stalls faked: `web/visit/NOTES.md`.

## Sounds

`sounds.ts` (#445). Made with Web Audio on the AudioContext the mic already
keeps running, so a sound takes no new audio focus. Softer than the tones
(gain 0.05 to 0.15 against 0.4) and shorter than 0.6 s.

| Sound | What | When (in `web/visit`) |
|---|---|---|
| `processing` | one soft 1.4 kHz tick | from 1 s into a wait for the brain or a save, every 1.5 s |
| `saved` | rising C5 to G5 | just before "Saved. Say Dastak at the next door." |
| `failed` | falling low square-wave buzz, 196 then 147 Hz | just before any spoken failure |

The #232 `unheard` tone (sine, 440 then 330 Hz) is kept separate: it comes
after a line the phone could not say and means "read the screen", while
`failed` comes before a line that is heard and means "something went wrong".

So that Android never pauses speech for them (#232):
- `cue()` goes through the speech queue: it waits for the line before it, then
  250 ms (`SOUND_GAP_MS`) after that line ended, plays, and holds the queue
  (and the muted mic) until it ends. The next line waits 250 ms after it.
- The tick plays only while the queue is empty and 250 ms after it emptied.
  `speak()`, `cue()`, `hush()` and `stop()` end it before anything is queued,
  and a line queued just after a tick waits for the tick to end plus 250 ms.
- `cancel()`/`resume()` before each line and the watchdog are untouched.

Switches: `sounds` in the tenant config, sent by `GET /api/voice/config`;
`?sounds=off|on` (kept in `localStorage` as `dastak.sounds`); the switch on
the test page. `effectiveSounds()` folds them together: the phone can only
turn sounds off. No answer from the server means no sounds.

## Voice

`voices.ts`. The language is `speechVoice.lang` in the tenant config (`en-IN`
for `kb`), sent to the phone by `GET /api/voice/config`. A new value needs a
server restart and a page reload.

- Best installed voice: exact tag (`en_IN` counts), else a longer tag or the
  tag in the voice's name; offline voices first.
- None: the phone's default voice, with `utterance.lang` still set.
- `VoiceChooser` keeps listening for `voiceschanged` and keeps the last list,
  as Android can answer `getVoices()` with nothing before the list loads and
  while its speech engine restarts. The first line waits for the list once, up
  to 3 s (`VOICES_WAIT_MS`); later lines never wait (#455). The test page shows
  the choice.
- Until the server answers, `en-IN` is assumed.

## Speech service

- Model `scribe_v3_live`, `language_code=en` (there is no `en-IN` option),
  server voice detection with 0.8 s of silence ending a segment. Word scores
  on each commit (`include_timestamps`) only with the confidence guard. All in
  `scribe.ts`.
- The phone gets a single-use token from `GET /api/voice/token`
  (`server/voice/route.ts`), which also returns `keyTerms` from
  `config/speech-glossary.json`. **Key terms are the command phrases only.**
  Biasing towards SPAQ, dose, months and fever made the recogniser hear them
  in room noise. `mishearings` in that file is for the brain.
- While the phone speaks, and 300 ms after, silence is sent instead of the mic.
  The server closes a socket that goes 15 s without messages. In silence it
  sends a keepalive (an empty or repeated partial) about every 1.6 s.
- **The phone never commits by hand.** A commit with under 0.3 s of new audio
  gets `commit_throttled` and the server closes the session.
- A drop reconnects with a fresh token. "Signal lost, reconnecting" is said
  once, and only if the line is still down after 3 s (`QUIET_RECONNECT_MS`).
  The close code is logged.

## Words nobody said

Guards that keep phantom words ("Fever.", "Dose.") from the transcript, and so
from the brain. Besides key terms being the command phrases only:

| Guard | Default | Test page | What it does |
|---|---|---|---|
| `gate` (`gate.ts`) | on | `?gate=0` turns it off | A block quieter than 3 times the quietest block of the last 3 s is sent as silence. Blocks go out 100 ms late so word starts are kept; the gate holds open 600 ms after speech. |
| `confidence` (`trust.ts`) | **off** | `?conf=1` turns it on | Asks for word scores. A commit whose text (commands removed) is one or two words is kept only if every word scored at least -1. Commands still count. Off because it can drop a quietly said "Yes" or "Fever"; the phone test decides whether it comes back. |
| `dropShort` | on | `?drop=0` turns it off | When the line drops, uncommitted words are kept only if there are three or more. The server repeats its last guess while the room is quiet, so a lone "Fever." could otherwise be kept. |

In code: `createVoice({ guards: { confidence: true } })`; defaults in
`DEFAULT_GUARDS`. The engine logs `voice guards: …` when it starts, and the
test page puts the same line in the run's summary and details.

## Microphone

`noiseSuppression`, `echoCancellation` and `autoGainControl` are on, mic only,
preferring a wired or USB earphone. To turn one off for testing, add to the
test page address:

| Setting | Address |
|---|---|
| Noise suppression off | `/voice/voice-test.html?ns=0` |
| Echo cancellation off | `/voice/voice-test.html?ec=0` |
| Auto gain off | `/voice/voice-test.html?agc=0` |
| All off | `?ns=0&ec=0&agc=0` |

The phantom-word switches (`?gate=0`, `?conf=1`, `?drop=0`) are in
"Words nobody said" above.

In code: `createVoice({ audio: { noiseSuppression: false } })`.
The test page shows what the browser actually applied.

## How to run

Part of the static app. `web/` has no build step, so the compiled `.js` is
committed next to each `.ts`. **Edit the `.ts`, rebuild, commit both.** The
root `npm run typecheck` does not cover this folder.

```bash
cd dastak && npm install && npm --prefix web/voice run build
npm run build && npm start   # needs ELEVENLABS_API_KEY in dastak/.env
```

Test page: `/voice/voice-test.html` (HTTPS or `localhost`). `?stub` runs it
with fake commands and no microphone.

On Stop the page **uploads a recording, the transcript and the counts** to the
team's test log (`web/evidence/NOTES.md`), so build `web/evidence` too. The
recording uses its own mic stream; `?record=0` turns it off.

## How to test

```bash
cd dastak && npm --prefix web/voice test
```

Typechecks, builds, then tests the matcher, engine, browser helpers and token
route with fakes. `tests/engine.test.js` checks on a fake clock that no sound
ever starts during a line or within 250 ms of one; `tests/sounds.test.js`
covers the switches and the tick's timing. One test is live: it asks the token route for a real token,
and is skipped if `ELEVENLABS_API_KEY` is not set.

## Status

Built and unit-tested; the live token test passes. On 23 Dec 2026 synthetic
speech (macOS en-IN voice) through the real engine to ElevenLabs scored 10/10:
seven commands recognised, three ordinary sentences with no command, no
protocol errors. Also run in desktop headless Chrome with a fake microphone.

Phone tests on 23 Dec 2026 (Moto, Chrome) found phantom words, late beeps
and repeated reconnects; fixed the same day (`docs/reports/2026-12-23-voice-fixes.md`).
After the fix, the real engine run live for 11 minutes on a synthetic track
(Indian English voice, hiss and babble; all four guards on) stayed on one
connection with no error, no false command and no word that was not spoken.
With the final defaults (confidence guard off), a 4-minute rerun gave the same,
with commands 0.4 to 1.3 s after the end of speech.

**The fixes are not yet tried on the phone.** The checklist is in
`docs/reports/2026-12-22-s2-voice.md`.

## Known issues

- Sounds (#445) are tested on a fake clock and in desktop headless Chrome
  only, not yet on a phone.

- If the phone's speech engine is dead for good, each message costs up to 4 s
  of muted mic (two 2 s tries) before its tone. Not yet seen on a phone.
- On 23 Dec 2026 the earphone went silent mid-session on the Moto (#214). The
  fix above is tested with faked stalls only; the phone cause is not confirmed.

- The gate ratio (3) and the confidence floor (-1) come from synthetic tests,
  not from phone recordings. A very soft voice in a loud room may be gated.
  With `?conf=1`, a short answer ("Yes.") heard weakly is dropped.
- A bare "Dastak" fires 0.8 s after it stops changing, so the beep for it
  comes a little later than for the other commands.

- Speech during an outage is lost. The mic is not buffered.
- The worker cannot interrupt the readback by voice; the mic is silenced.
- A long pause between "Dastak" and "done" splits them: it starts a visit and
  drops "done". Say the command again.
- Screen lock or switching apps is likely to stop the mic. Untested.
- The token route has no login, like the rest of the API, so anyone who can
  reach the server can spend the ElevenLabs credit.
- Silence is billed, and key terms cost extra.
