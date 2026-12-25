# Event log and replay

Something happens in the field: a place reports that a medicine ran out, or that a child became ill after a dose. The engine writes it into one log, checks it against rules and facts, asks a system agent where a rule says so, and proposes an action. One gate decides whether that action is refused, only logged, told to somebody, asked for or done.

Everything here is made up. A past campaign is replayed as if it were live. SMS, WhatsApp, calls, email and HCM are stand-ins: they show the finished message on the page and send nothing. Email can also go to the sharing service's test inbox, if you switch it on (below). Nothing can reach a real address.

## Start

Node 24. From `agentic-reporting/`:

```bash
npm ci --prefix platform/access && npm ci --prefix platform/engine
cd platform/engine && node index.mjs        # http://127.0.0.1:8580
```

It starts with a small invented campaign. **The agents' answers are prepared:** a stand-in with fixed answers takes the place of a language model, and the pages say so at the top. No key is needed and nothing costs money. A real model answers only if you set `ENGINE_REAL_MODEL` and either `ENGINE_SPEND_FILE`, for our own limit of 5 USD a day, with `ANTHROPIC_API_KEY`, or `ENGINE_MODEL_URL` and `ENGINE_MODEL_KEY` for a LiteLLM server that holds the budget. The pages then say that an AI model reads the messages. If it gives no answer, a prepared one stands in only for the example sentence "SPAQ is finished here"; for every other message a person hears that nobody could check it. Choose a made-up person on the page; there is no password, so keep it on your own machine. The first start only logs. "Mode" on the page lets it act.

`ENGINE_RULES=gate/rules-demo` starts it with rules for showing: the same place may ask for medicine again after two minutes.

The log is in `state/`. Delete that folder to begin again.

## Tests

From `agentic-reporting/`, `./test.sh engine` installs what is needed and runs them. By hand, after `npm ci --prefix platform/identity/lib/node`, from this folder:

```bash
node --test --test-concurrency=1 "core/test/*.test.mjs" "gate/test/*.test.mjs" "agents/test/*.test.mjs" "ui/test/*.test.mjs"
```

## Where things are

| | |
|---|---|
| `CONTRACT.md` | what the parts promise each other; the numbers in comments point to its section 12 |
| `core/` | log, clock, replay, server |
| `gate/` | rules, levels, permission, limits, stand-ins for the channels |
| `agents/` | the agents, the model call and the check of every answer: [agents/README.md](agents/README.md) |
| `ui/` | the pages |

What people may see and do comes from the same access policy as the app: `platform/access`.

## Propose an action by hand

"Propose an action" on the page "Live" does by hand what an agent does: choose the action, the place and the recipient, and the page says what will happen before you send it. The same gate decides. Nobody can say yes to their own proposal; the next person up does. What you type is also checked for signs of illness, and it never goes out by email.

An answer to a question stands on the list of whoever asked until they press "Seen". Only an answer by the person who was asked closes the question.

## Email into the test inbox

Off unless you set it. The sharing service must run on the same machine, with sign-in and its test inbox. From this folder, make a key for the engine and start it with the key:

```
mkdir -p ../../services/share/state/keys
(umask 077; openssl rand -hex 32 > ../../services/share/state/keys/engine.key)
ENGINE_EMAIL=test-inbox ENGINE_EMAIL_KEY_FILE=../../services/share/state/keys/engine.key node index.mjs
```

- Emails go only to made-up accounts, found by role and place, and only through our sharing service on this machine.
- Before each one, the engine asks the access policy whether this person may read everything in the message. If not, or if that can't be checked, nothing is sent and the story says why.
- Text written by a model never goes out by email, only fixed sentences.

## Reports by call

Off unless you set `ENGINE_CALLS=on`. Supervisors then report by phone or on a call page, and the engine puts their reports together for the officer in charge of the district:

- When enough different people have called from one district within some minutes (`gate/rules/calls.yaml`), the engine rings that officer's call page, once, with all the reports. `ENGINE_CALLS_AFTER=1` rings after a single report, for showing it.
- What the officer hears is put together by code from fixed sentences, in 20 seconds at most. No model writes it.
- It rings only on the officer's own open page, for 30 seconds. An answer by voice or button is stored in the story, and so is a call that nobody picked up.
- **An answer by phone never settles a question about somebody's health.** That still needs a written answer or "Seen".
- `GET /api/calls` lists the calls for the signed-in person, and `POST /api/calls/<id>` takes what they do. No real phone rings.

## Known limits

- Reports by call: the desk speaks only English, and nobody is rung whose page is closed; their report waits on the page.

- The stand-in for the model knows only certain wordings. A report worded differently is treated as unsure and goes to a person.
- A message in free words and a report sent as "stock ran out" about the same shortage lead to two requests, not one.
- **A report about a child's health while many others wait:** our goal is that the message is on its way within 2 seconds. If very many reports arrive at the same moment while the stand-in for the model is in use, they block the engine for a short time, and the new report has to wait. With 300 other reports in the same moment, it took 1.4 to 3.5 seconds in our tests with enough computing power, and up to 8 seconds in the worst run with deliberately overloaded processor cores. We haven't measured this with a real model.
- **A child's health problem that only the model recognises**, because no word of the list is in the report, also depends on how long the queue is. Our limit for these is 10 seconds. In 32 runs of these tests somebody was told after 5.9 seconds at the latest. If the waiting reports are unclear as well, it takes longer:
- **Many reports at once:** in our tests with 300 unclear reports at the same moment and a stand-in for the model, the engine gave up waiting for the model's answer 7 to 9 seconds after the newest report arrived. The message to a person, which says that there are more than 20 such reports, went out after 7 to 18 seconds, and the newest report stood on the page after 8 to 34 seconds. The long times are from runs with deliberately overloaded processor cores.
- **Many messages about health from one district:** more than 20 clear ones to one person in an hour become one message with their number, and all of them stand on the page. Unclear reports are counted apart, so they never hold back a clear one.
- **A sign of illness that the word list doesn't hold:** if the model then wrongly says "no", nobody gets a health message. The report still stands on the page of the person responsible, or an ordinary message about it goes out, but neither says that it may be about a child's health.
- **A release with its own copy of the shared code** gets a repair in the reader of the access rules or in the sign-in only with the next release of the engine. `/health` names what is behind. Access rules in a form it can't read lock everybody out until then.
- Signing out in another tool ends an open engine page within seconds. If Keycloak doesn't answer, the page says that sign-in isn't available.
- It has never run with real data or real channels, and no field user has tried it.
- **The health check before the real model is no guarantee.** What it recognises as being about somebody's health, or isn't sure about, goes to a person and not to the model. In our test, with sentences its author hadn't seen, none of 96 about health reached the model; before the check all 96 did. Others still can. Of 3,600 made-up refusals with a health reason, none did. The price: 59 of 136 deliberately awkward ordinary sentences were held back too, and a person has to read them. All sentences were made up and in English; anything it doesn't know, other languages included, is held back.
- **An officer's answer to a message about health:** only a clear sign in it brings a new message to the next boss. Softer words often bring none: 8 of 16 in our test, counted with the check before 24 December, 22:44. They stand on the next boss's page to be read. The same holds for what an officer says in a call beyond the answer: 6 of 8 softer signs brought no message, counted with that earlier check too.
- With a real model switched on, the text of field reports goes to its provider, Anthropic, or first to the LiteLLM server you name. It was only tried on made-up messages: [agents/README.md](agents/README.md#known-limits). The log keeps every report's text, also about a child's health, and has no end date yet.
- Free text can hold names. Phone numbers and email addresses are masked before they are stored; names are not.
- French and Hindi sentences have not been read by a native speaker.
