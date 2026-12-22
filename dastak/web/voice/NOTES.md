# web/voice

Ears and mouth. Speech recognition in (Chrome's `webkitSpeechRecognition`),
speech synthesis out (through the worker's earphone).

Two jobs that must not interfere:

1. **Commands.** Spot `dastak`, `dastak done`, `dastak skip`, `same`, `new`,
   `okay` in the stream and drive the visit state machine. The full list is
   `Command` in `contracts/index.ts`.
2. **Transcript.** Everything else, captured verbatim and handed to the brain.

The readback talks while the microphone is live, so the recogniser must not
hear the earphone and treat it as the worker speaking.

## How to run

Part of the static app; served at `/`. Chrome on the phone, over HTTPS or
`localhost`.

## How to test

Intended: the command matcher tested as a pure function over transcript
strings, including the near misses a noisy doorway produces ("the stack",
"dastak done" split across two results). The recogniser lifecycle has to be
tested on a real phone.

## Status

Empty. The command vocabulary is fixed in `contracts/index.ts`; no code.

## Known issues

- Chrome-only. There is no cross-browser speech recognition that works here.
- Recognition stops on silence and must be restarted; restarts drop audio, so
  a command spoken at exactly the wrong moment can be missed.
- Command words must survive accents and background noise. Matching needs to
  be fuzzy, which risks a stray "okay" in conversation filing a visit early —
  the reason `okay` only ever confirms a readback that was just spoken.
- Barge-in (worker interrupting the readback) is not designed.
