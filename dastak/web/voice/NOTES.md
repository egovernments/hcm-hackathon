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
voice.clearTranscript();                     // at "dastak"
capture.transcript = voice.transcript;       // at "dastak done"
await voice.speak(result.summarySpoken);
voice.playTone('start');                     // 'start' | 'briefing_done' | 'saved'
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
- Extra events beyond the basic three: `partial` and `heard` (raw text, for the
  test page) and `status` (`connecting`, `listening`, `reconnecting`,
  `stopped`).

## Commands

`Dastak`, then nothing, `done`, `revisit`, `new house`, `skip`, `confirm` or
`cancel`. Matched on committed text only. Accepted mishearings are all at the
top of `matcher.ts`. "the stuck" and "dust duck" are ordinary English, so they
count only when said on their own.

The earphone's inline button (media key) repeats the last command.

## Speech service

- Model `scribe_v3_live`, `language_code=en` (there is no `en-IN` option),
  server voice detection with 0.8 s of silence ending a segment. All in
  `scribe.ts`.
- The phone gets a single-use token from `GET /api/voice/token`
  (`server/voice/route.ts`), which also returns `keyTerms` from
  `config/speech-glossary.json`. `mishearings` in that file is for the brain.
- While the phone speaks, and 300 ms after, silence is sent instead of the mic.
  The server closes a socket that goes 15 s without messages.
- A drop reconnects with a fresh token and says "Signal lost, reconnecting"
  once. Uncommitted words are kept in the transcript.
- If street noise stops the server ending a segment, a command that has sat
  unchanged for 1.2 s is committed by the phone.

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

In code: `createVoice({ audio: { noiseSuppression: false } })`. The test page
shows what the browser actually applied.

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
route with fakes. One test is live: it asks the token route for a real token,
and is skipped if `ELEVENLABS_API_KEY` is not set.

## Status

Built and unit-tested; the live token test passes. On 23 Dec 2026 synthetic
speech (macOS en-IN voice) through the real engine to ElevenLabs scored 10/10:
seven commands recognised, three ordinary sentences with no command, no
protocol errors. Also run in desktop headless Chrome with a fake microphone.

**Not yet tried with a real voice or on a phone.** The checklist is in
`docs/reports/2026-12-22-s2-voice.md`.

## Known issues

- Speech during an outage is lost. The mic is not buffered.
- The worker cannot interrupt the readback by voice; the mic is silenced.
- A long pause between "Dastak" and "done" splits them: it starts a visit and
  drops "done". Say the command again.
- Screen lock or switching apps is likely to stop the mic. Untested.
- The token route has no login, like the rest of the API, so anyone who can
  reach the server can spend the ElevenLabs credit.
- Silence is billed, and key terms cost extra.
