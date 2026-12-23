# Voice fixes from phone testing: 23 Dec 2026

Branch `dastak-voice-fix`, issue #187, PR into `dastak` (not merged).
Phone tests (Moto, Chrome, ElevenLabs `scribe_v3_live`) found three faults:
phantom words, late beeps and repeated "Signal lost, reconnecting".
All three are fixed in `web/voice` and `config/speech-glossary.json`.
Before every commit, `npm run lint`, `npm run typecheck` and `npm test` passed.
After merging the latest `dastak` (up to ea387d8), `npm test` runs 221 tests: 219 pass and
2 live tests skip.

**Not yet checked on the phone.** Everything below was measured on a laptop
against the live ElevenLabs service, with synthetic speech and noise.

## How it was investigated

A probe script (kept out of the repo) opened the realtime socket with the
engine's settings and sent chosen audio: digital silence, white noise, hiss,
"babble" (noise shaped like distant voices), breathing and macOS speech.
It logged message types, times and, for scored commits, the word confidences.
No audio or transcript of a real person was used. Logs held only synthetic text.

## 1. Phantom words

**Cause.** The key-term list biased the recogniser towards SPAQ, dose, months
and fever.
- With babble noise and the full list, the partial transcript showed "Fever."
  and repeated it for over 30 s.
- With the command phrases only, or no key terms, the same noise gave no
  "Fever." A one-word "No." still appeared in some babble.
- The phantoms stayed in the partial text; none was committed in these tests.
  The phone could still keep one: when the line dropped, the engine kept any
  uncommitted partial as real words. With 5–6 drops a session, a standing
  "Fever." would be kept each time. So faults 1 and 3 fed each other.
- Without the bias, synthetic speech still came out as "SPAQ", "dose" and
  "fever" correctly.

**Fix.** Four guards. Three are on by default; the confidence check is off.

| # | Guard | Default | Test page |
| --- | --- | --- | --- |
| 1 | Key terms are the 7 command phrases only (`config/speech-glossary.json`) | on | (config) |
| 2 | Voice gate (`gate.ts`) | on | `?gate=0` turns it off |
| 3 | Confidence check on one- and two-word commits (`trust.ts`) | **off** | `?conf=1` turns it on |
| 4 | Drop short left-over text on a disconnect | on | `?drop=0` turns it off |

1. Removes the bias that produced "Fever." in the probe.
2. Sends room noise as true silence. A block must be 3 times louder than the
   quietest block of the last 3 s. It is sent 100 ms late so word starts are
   kept, and the gate holds open 600 ms after speech. Live, digital silence
   produced no phantoms in 16 minutes.
3. Asks for word scores (`include_timestamps`). Text of one or two words, once
   commands are removed, is kept only if every word scores at least -1 (log
   probability). Clear synthetic speech scored -0.3 to -0.75. Longer text is
   always kept, and commands in the segment still count. **Off by default:**
   it can drop a quietly said "Yes" or "Fever", which the brain needs. With it
   off, no scores are asked for and commits are used at once. The code and its
   tests stay in; the phone test decides whether it comes back.
4. On a drop, uncommitted words are kept only if there are three or more.

The engine logs `voice guards: gate on, confidence off, dropShort on` (or
whatever is set) when it starts. The test page puts the same line at the top
of its "heard" list, at the start of the run's summary and in its details, so
every logged test run says which guards were on.

Tests:
- The gate: silence, hiss at three levels, speech over hiss, and a room that
  gets louder.
- The engine: a hissing room; a repeated "Fever." partial, then a drop; the
  defaults; the start-up log line.
- Guard 3 off: a quiet "Yes" and a weak "Fever" are kept, and no scores are
  asked for.
- Guard 3 on: low-confidence "Fever.", "SPAQ" and "Dose." are dropped, and a
  command inside a weak segment still counts.
- Guard 4 off: a short left-over is kept.

## 2. Command latency

**Cause.** Commands were matched only on committed text. The server commits
after 0.8 s of quiet, and while anyone keeps talking or noise continues it does
not commit at all. Live, "Dastak done." appeared in the partial 4.2 s before
the commit, because the speech went on. Babble noise held one segment open for
36 s.

**Fix.** Commands are acted on from the partial (`settledCommands` in
`matcher.ts`):
- a command with its ending fires at once;
- a bare "Dastak" fires after two more words, or once it has sat unchanged for
  0.8 s (it could still become "Dastak done");
- "the stuck" and "dust duck" still wait for the commit;
- the commit skips commands already acted on;
- words before a command are kept before it fires, so `clearTranscript()` at
  "dastak" still keeps only what follows.

**False commands.** Still zero. A new test feeds every prefix of each of the 30
household sentences (cut at every character), settled and not settled: no
command.

**Measured live**, same 4-minute synthetic track, delay from end of speech to
command:

| | Median | Slowest | Command mid-sentence |
| --- | --- | --- | --- |
| Before | 1.31 s | 3.15 s | 3.15 s |
| After | 0.60 s | 1.45 s (bare "Dastak") | 0.53 s |

## 3. Reconnects

**Ruled out.**
- *Idle timeout.* In silence the server sends a keepalive about every 1.6 s
  (largest gap 2.1 s in 16 minutes), well inside the engine's 8 s watchdog.
- *Token expiry.* The single-use token is spent when the socket opens. A raw
  socket stayed open for 16 minutes, past the token's 15-minute life.
- *Session limit.* None was reached in 16 minutes.

**Cause found.** A commit sent with under 0.3 s of new audio gets
`commit_throttled`, and **the server then closes the session**. The live reply
was "Session closed: only 0.20s of uncommitted audio". The engine sent such a
commit itself: a "nudge" 1.2 s after a command partial stopped changing. If the
server's own commit got there first, the nudge carried almost no new audio. The
engine treated `commit_throttled` as harmless, so it then saw a closed socket
as a lost line. Commands were said often in testing, so this fits 5–6 drops a
session on good wifi.

A laptop run did not reproduce the crossing by itself, since the server's own
commit came 0.6 s after the last word, well before the nudge. Phone timing
(noise, slower network) narrows that gap. This is the likely cause, not a
certain one.

**Fix.**
- The nudge is gone: commands now come from partials, so it is not needed. The
  phone never commits.
- `commit_throttled` now counts as a drop rather than being ignored.
- The close code is logged (code only), to confirm the cause on the phone.
- A drop that reconnects within 3 s is not announced. A longer outage is still
  said once, and a line that keeps dropping is still said.

**Measured live.** The real engine (compiled `web/voice`, run in Node with a
fake microphone) ran 11 minutes on hiss, babble and quiet with 38 utterances.
This was before guard 3 was turned off, so all four guards were on. Result:
one token, no reconnect, no error, no close. 177 transcript words, none of
them unspoken. Guard 3 does not touch the connection.

With the final defaults (guard 3 off), the first 4 minutes of the same track
were run again. Result: one token, no reconnect, no error. All 7 commands
fired, none false, 0.38 to 1.32 s after the end of speech (median 0.76 s).
69 transcript words, none of them unspoken.

## Outside the stated scope

`server/voice/route.test.ts` checked that the glossary contained SPAQ, dose,
months and fever. Cutting the list fails that test, so its assertion now checks
the command phrases and that the four words are absent. It is a test-only
change, in the glossary commit.

## Open

- **Try it on the phone**: indoors, quiet room, 10 minutes, saying commands
  often. Watch for `speech service closed:` in the console: any code there is a
  drop that is still happening.
- **Guard 3 on or off.** Compare phone runs with and without `?conf=1`: count
  phantom one-word segments in a quiet room, and short answers ("Yes",
  "Fever") lost while talking quietly.
- The gate ratio (3) and the confidence floor (-1) come from synthetic audio.
  Tune them from phone recordings. A very soft voice in a loud street may be
  gated (`?gate=0` to compare).
- A bare "Dastak" is the slowest command (about 1.4 s). Lowering `SETTLE_MS`
  speeds it up but splits "Dastak … done" more easily.
- Speech during an outage is still lost; the mic is not buffered.
