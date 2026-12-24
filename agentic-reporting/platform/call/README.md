# Call

A page like a phone call, one more way into the event engine. A field supervisor says what happened, hears it read back and says yes. The words then enter the engine by the same door as an SMS. The page has no rules and takes no decisions. Made-up data; nobody real is called.

## Run

From `agentic-reporting/`, with Node 24. The engine must take calls:

```bash
npm ci --prefix platform/access && npm ci --prefix platform/engine && npm ci --prefix platform/call
(cd platform/engine && ENGINE_CALLS=on node index.mjs) &             # http://127.0.0.1:8580
cd platform/call && CALL_ENGINE=http://127.0.0.1:8580 CALL_MARK=field node server.mjs   # http://127.0.0.1:18700
```

**Without a key, calls work with typed words.** A stand-in shows what the desk says and you type what the caller would say. No sound goes anywhere.

**With voice** you need your own key for Deepgram, which costs money. Put it into the environment as `DEEPGRAM_API_KEY` and start the server with `CALL_LINE=voice`.

**The desk's fixed sentences** can be spoken without waiting if their sound was made beforehand. Those sound files are not in this copy, because Deepgram's voices made them. To make them with your key, run `node speech/make.mjs flux-tobi-en` and `node speech/make.mjs aura-2-harmonia-en`. Without them, the voice makes each sentence during the call, which takes a little longer.

| Setting | Default | |
|---|---|---|
| `CALL_HOST`, `CALL_PORT` | 127.0.0.1, 18700 | only 127.0.0.1; put a proxy with https in front of it for others |
| `CALL_ENGINE`, `CALL_ENGINE_PUBLIC` | http://127.0.0.1:18590, none | where our server reaches the engine; its address for the link to the story. No link without it, or if it is http on an https page |
| `CALL_SIGN_IN`, `CALL_BASE_URL` | `demo`, none | `demo`: a made-up person is chosen. `token`: Keycloak, and the address people open; the engine must take tokens, too |
| `CALL_PUBLIC_HOSTS` | none | further names this page answers to, with commas. Only with `token`, otherwise the server doesn't start |
| `CALL_STATE`, `CALL_MINUTES` | `state/`, as `CALL_STATE` | words the engine doesn't have yet; the count of call minutes. Servers with the same minutes folder share the limits |
| `CALL_MARK` | `text` | `field` for an engine that takes `confirmed`, as the one in this copy does |
| `CALL_LANGUAGE`, `CALL_VOICES` | `en`, `flux-tobi-en,aura-2-harmonia-en` | only English is built; the voice, and the one that takes over. Run `speech/make.mjs <voice>` for each |
| `CALL_FIRST_VERSION` | none | `1` marks the page as a first version |

For tests only: `CALL_RING_MS`, `CALL_PACE`, `CALL_WAIT_MS`, `CALL_LOST_MS`, `CALL_RETRY_MS`, `CALL_FIXED`, `CALL_TEST_DEEPGRAM`.

## Test

    npm test                 # about two minutes; its own engine and Deepgram stand-in, ports 18700 to 18749

`./test.sh engine`, from `agentic-reporting/`, installs what is needed first and runs them before the tests of the engine. No test here calls Deepgram. A real microphone, loudspeakers and echo can only be tried by a person.

## How it works

1. The browser sends the sound to our server over a WebSocket, with its sign-in. Our server passes it to Deepgram and shows the words while the caller speaks. Only `lib/deepgram.mjs` has the key.
2. The desk reads the words back. Yes or No, by voice or button; a correction changes the report, which is read back again before any yes. If none of the caller's places was heard, it asks; only a yes puts a place into the report (`lib/places.mjs`).
3. `lib/door.mjs`, the only way to the engine, sends `POST /api/capture`, channel `call`, key `call:<id>:<part>`. Only a 202 leads to "Passed on". Over 1,000 characters it is split between words into parts, never cut.

A line is `open() → { browser, say, prepare, hush, finish }`: `lib/line-standin.mjs` or `lib/line-voice.mjs`. After changing one of the desk's fixed sentences run `speech/make.mjs`; until then the old sound isn't used.

**Who reads the words.** The page asks the engine's `/api/status` as the signed-in person. With `answers: "model"` it says before both buttons that an AI model reads what is said or typed; if the engine doesn't tell, that one may. Nobody can start a call or pass on earlier words before their page has shown that (409 `told`), so a page opened before the model was switched on shows it, too. A call already going on doesn't.

**The desk calls somebody.** `lib/ring.mjs` asks the engine once a second for each signed-in person with an open page (`GET /api/calls`); the engine alone decides whose call it is. The page rings, `lib/brief.mjs` tells the report sentence by sentence and takes one answer, by voice or button. A step needs a clear yes; the desk says "done" only after the engine has stored the answer. Without an answer it asks once more and says goodbye. Somebody in a call themselves is rung afterwards.

**Hearing the desk.** It rings for two seconds before the desk speaks, because a headset needs that long. A page the browser keeps silent says so and has a button; "I can't hear the desk" repeats the sentence and shows where the sound goes.

**When something goes wrong,** nothing heard gets lost. After a hang-up, a lost line or no answer, the words are passed on, marked "not confirmed by the caller". After a crash they wait in a file until that person presses "Pass on now". If the engine is away the page says "This was NOT passed on", keeps trying with the same key and refuses new calls. If Deepgram breaks off it is tried again twice, then typing is offered.

## Decisions and limits

- **Deepgram Flux, at its EU address,** because it says itself when somebody has finished, and takes our place and medicine names as hints. If the desk's voice (Tobi) fails, Harmonia says the whole sentence and stays for the rest of the call. There is no second recogniser: without Deepgram, people type.
- **Privacy:** the audio and the words read back go to Deepgram, a company outside our control; the page says so before the call. Every request opts out of model training. We never store audio, and our log has times, lengths and results, never words.
- **Public name:** browsers give the microphone only to https or localhost. Role and area come from Keycloak alone (organisation HCMDEMO), the token stays on our server, and only our own page may steer a call. After a sign-out the call ends within seconds; words not passed on are kept for that person only.
- **What counts as a yes:** some polite refusals are still taken as a yes, and some clear answers are asked for again. A plain "yes" or "no", or the buttons, are safe. The repair is made, but not in this version.
- **At most** 4 voice calls at once, 10 minutes a call, 60 minutes a day; listening then costs under 0.40 USD a day by Deepgram's list, the voice comes on top. Typing isn't limited.
- **English only,** and the page says so. Voices for Hindi weren't checked. With ten made-up voices, 22 of 30 places were right at once and 27 after the question.
- **Not built:** a real phone, and ringing somebody whose page is closed; their report goes to the inbox.

**In a browser:** `PLAYWRIGHT=… CHROME=… node test/rings.mjs` checks that every open page rings, also behind a proxy that holds answers back.

**Behind nginx:** the pages of the event log still use event streams, and a second web server further out may hold them back. `proxy_pass_header X-Accel-Buffering;` passes our wish for no buffering on to it.
