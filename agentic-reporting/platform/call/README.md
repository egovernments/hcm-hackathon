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
| `CALL_MIND`, `CALL_MIND_MODEL` | `off`, `claude-haiku-5-5` | `on` lets a model sort what callers want; it needs `ANTHROPIC_API_KEY` |
| `CALL_MIND_USD`, `CALL_MIND_SPEND` | 3, `<state>/mind-spend.jsonl` | the most the model may cost in a day, in US dollars, for all callers together; the record of costs |
| `CALL_FIGURES` | none | address of the AI chat, for questions about figures. Not in this copy |
| `CALL_FIRST_VERSION` | none | `1` marks the page as a first version |

For tests only: `CALL_RING_MS`, `CALL_PACE`, `CALL_WAIT_MS`, `CALL_LOST_MS`, `CALL_RETRY_MS`, `CALL_FIXED`, `CALL_TEST_DEEPGRAM`, `CALL_TEST_MIND`.

## Test

    npm test                 # about two minutes; its own engine and Deepgram stand-in, ports 18700 to 18749

`./test.sh engine`, from `agentic-reporting/`, installs what is needed first and runs them before the tests of the engine. No test here calls Deepgram or a model. `test/mind-set.mjs`, `mind-talks.mjs` and `mind-form.mjs` do ask the real model; they cost money and only run when somebody starts them. A real microphone, loudspeakers and echo can only be tried by a person.

## How it works

1. The browser sends the sound to our server over a WebSocket, with its sign-in. Our server passes it to Deepgram and shows the words while the caller speaks. Only `lib/deepgram.mjs` has the key.
2. The desk reads the words back. Yes or No, by voice or button; a correction changes the report, which is read back again before any yes. If none of the caller's places was heard, it asks; only a yes puts a place into the report (`lib/places.mjs`).
3. `lib/door.mjs`, the only way to the engine, sends `POST /api/capture`, channel `call`, key `call:<id>:<part>`. Only a 202 leads to "Passed on". Over 1,000 characters it is split between words into parts, never cut.

A line is `open() → { browser, say, prepare, hush, finish }`: `lib/line-standin.mjs` or `lib/line-voice.mjs`. After changing one of the desk's fixed sentences run `speech/make.mjs`; until then the old sound isn't used.

**Who reads the words.** The page asks the engine's `/api/status` as the signed-in person. With `answers: "model"` it says before both buttons what an AI model reads: every word if the desk's own model is on, otherwise a report once it is passed on, and never what may be about somebody's health; if the engine doesn't tell, that one may. Nobody can start a call or pass on earlier words before their page has shown that (409 `told`), so a page opened before the model was switched on shows it, too. A call already going on doesn't.

**The desk calls somebody.** `lib/ring.mjs` asks the engine once a second for each signed-in person with an open page (`GET /api/calls`); the engine alone decides whose call it is. The page rings, `lib/brief.mjs` tells the report sentence by sentence and takes one answer, by voice or button. A step needs a clear yes; the desk says "done" only after the engine has stored the answer. Without an answer it asks once more and says goodbye. Somebody in a call themselves is rung afterwards.

**Subtitles.** `public/js/subtitles.js`: the desk's sentence stands in one fixed box, cut into pieces that change with the sound (the server sends the text along with it, `{"play":n,"text":…}`); the caller's words stand above it while they are spoken. A sentence moves into the list above when the desk begins the next one. After the call the whole conversation can be read.

**The desk understands what callers want.** Off unless `CALL_MIND=on`; then it needs your own Anthropic key, `ANTHROPIC_API_KEY`, which costs money. `lib/mind.mjs` asks a model what is a report, what a question and what a goodbye, and `lib/judge.mjs` keeps the words until that is settled. The model answers only with what its tools gave it: the state of the caller's reports (`lib/reports.mjs`, asked from the engine as the caller) and, with `CALL_FIGURES`, figures from the AI chat (`lib/figures.mjs`, with the caller's own sign-in); that chat isn't in this copy. Reading back, yes and no, and passing on stay with the fixed rules. Without the model, the desk takes reports, additions, corrections and a yes or no by fixed rules, and the warehouse can still be asked with the button. A question gets a plain "I can't answer questions right now. I can take a report." and isn't taken down as a report, unless it may hold news; then it is read back as well.

If the model is slow, fails or its money for the day is used up, every sentence is a report again, as without it. While a file named `mind-off` lies in the state folder the model is off, without a restart. The record of costs, `<state>/mind-spend.jsonl`, must be there, empty, before the start. Several call pages share one limit if they share that file. Who has no phone report of their own hears the latest one from their area, never as "your report"; they see the same in Campaign live. Before somebody calls or picks up, the page says that a model reads along; without that the server takes no words.

**What counts as a yes.** `clear()` in `lib/words.mjs`: agreement in ordinary words ("yes, let's do it", "that's right", "go ahead") counts at once. A question, a condition, a doubt or an extra that would change the request makes the desk ask again; a yes with an amount gets its own sentence, because the request can't carry one yet. The same rule holds in all three kinds of question: the desk's call, the warehouse, and a report read back. The model never answers them. A yes that may be the desk's own voice, or its question said back, is asked for again. What the caller adds is read back before a yes counts for it. A yes counts only once exactly this report or request has been read out and its question has begun (`lib/ear.mjs`). Whatever a caller says beside the question about the warehouse is kept, read back afterwards, and passed on if they hang up first. `test/answers.mjs` is the table for all this.

**What never reaches the desk's model.** `lib/gate.mjs` stands in front of every question to it and asks the check shared with the engine (`services/share/health.mjs`): only words that are clearly ordinary may go. One sentence that isn't closes the way for the rest of the call, and the fixed rules go on: the report is read back and passed on in full. If the check is missing or fails, nothing goes to the model. Two limits: words sent early, while somebody is still speaking, are judged by themselves; and speech recognition hears everything that is spoken.

**What the model knows.** `lib/context.mjs`: the caller's role and places, the campaign's day, and what this person may see on record, asked from the engine with their own sign-in. What others reported about somebody's health is only "a report about somebody's health" there. Nobody waits for it, and a call works without it.

**The advice to get help** never depends on a model. The gentler of its two sentences isn't live yet. A clear sign of illness (`isIll`) brings "If somebody is in danger, please get a health worker there now." in front of the desk's very next sentence, once per call. A doubtful report (`maybeIll`: whatever the shared check doesn't call ordinary, or everything if the check is missing) brings "If this is about somebody who is ill, please get a health worker." once per call, in front of the report being read back, so that nobody misses it by hanging up. The same two hold for what an officer says beside their answer. The desk speaks only English; for words in other languages the check recognises little, so there it's mostly the gentler sentence.

**What an officer says beside their answer.** When the desk calls an officer, every sentence that holds more than the answer goes to the engine with it (`words`, `typed`), once per call and at most 1,000 characters; after hanging up without an answer, everything they said does. The engine puts it into the story and says so with `kept: true`. Only then the desk says "I have also noted what else you said."; otherwise it says that it isn't passed on, and where to write it. What somebody says only after their answer can't go along, and the desk says that too. To the question about the warehouse, whoever says anything besides yes or no hears once more what was heard and that only their yes or no goes to the warehouse; only the next clear answer counts. Somebody who can't speak just then presses “Type” and writes; that counts like speaking, can be sent once the desk has asked, and is passed on as typed to an engine that lists it in `answered_by`, otherwise as `voice`. These words don't confirm anything and don't close a question about somebody's health.

**Contact the warehouse.** The district officer has a button for it before and during a call, or says it (the spoken way needs the model). `lib/order.mjs` leads through it: which place, the engine's own question, a clear yes, what came of it. `lib/depot.mjs` asks the engine as the caller every time (`/api/warehouse`); only its `may: "ask"` shows the button, and an engine that doesn't know the address shows none. A yes by button names the question it answers (`warehouse.ref`), so a second quick click never answers the next one. Somebody who may not ask says it as a report, and the officer decides. The message is simulated, and the page says so.

**Hearing the desk.** It rings for two seconds before the desk speaks, because a headset needs that long. A page the browser keeps silent says so and has a button; "I can't hear the desk" repeats the sentence and shows where the sound goes.

**When something goes wrong,** nothing heard gets lost. After a hang-up, a lost line or no answer, the words are passed on, marked "not confirmed by the caller". After a crash they wait in a file until that person presses "Pass on now". If the engine is away the page says "This was NOT passed on", keeps trying with the same key and refuses new calls. If Deepgram breaks off it is tried again twice, then typing is offered.

## Decisions and limits

- **Deepgram Flux, at its EU address,** because it says itself when somebody has finished, and takes our place and medicine names as hints. If the desk's voice (Tobi) fails, Harmonia says the whole sentence and stays for the rest of the call. There is no second recogniser: without Deepgram, people type.
- **Privacy:** the audio and the words read back go to Deepgram, a company outside our control; the page says so before the call. Every request opts out of model training. We never store audio, and our log has times, lengths and results, never words.
- **Public name:** browsers give the microphone only to https or localhost. Role and area come from Keycloak alone (organisation HCMDEMO), the token stays on our server, and only our own page may steer a call. After a sign-out the call ends within seconds; words not passed on are kept for that person only.
- **The model is switched off on our running system,** and stays off until that is decided separately. The check in front of it is no guarantee: in an independent count none of 96 made-up sentences about health would have got through, but others still can, and 59 of 136 ordinary ones were held back. The desk's advice to get a health worker needs no model, but comes only for a clear sign: for 35 of those 96 sentences, and by mistake for 2 of the 136. With the model on, this version was tried by voice only on a trial copy, and on the running system only with typed words.
- **A correction can be lost** on our running system when the desk calls an officer about the warehouse: if it sounds like the desk's own question, the desk doesn't take it and doesn't say so. In an independent test that happened with 3 of 26 awkward sentences. In this copy the call page names such words when the call ends. Not live yet.
- **"I understood nothing" still counts as understood** on our running system. In this copy it doesn't. Not live yet.
- **At most** 4 voice calls at once, 10 minutes a call, 60 minutes a day; listening then costs under 0.40 USD a day by Deepgram's list, the voice comes on top. Typing isn't limited.
- **English only,** and the page says so. Voices for Hindi weren't checked. With ten made-up voices, 22 of 30 places were right at once and 27 after the question.
- **Not built:** a real phone, and ringing somebody whose page is closed; their report goes to the inbox.

**In a browser:** `PLAYWRIGHT=… CHROME=… node test/rings.mjs` checks that every open page rings, also behind a proxy that holds answers back.

**Behind nginx:** the pages of the event log still use event streams, and a second web server further out may hold them back. `proxy_pass_header X-Accel-Buffering;` passes our wish for no buffering on to it.
