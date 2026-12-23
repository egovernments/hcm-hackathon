# System agents

Named colleagues with a job. They look at an event and the facts, and propose. They never act: only the gate does.
The binding text is `../CONTRACT.md`, section 7, 9 and 12.

| File | What it holds |
|---|---|
| `agents.yaml` | the agents, once for each district |
| `patterns.yaml` | every sentence that goes out without a person's yes, in English, French and Hindi |
| `api.mjs` | what Core and the gate use: `start`, `stop`, `handle`, `judge`, `render`, `matter`, `textProblems` |
| `check.mjs` | the check of every answer, in code; it holds even if the model believes an attack |
| `think.mjs`, `spend.mjs` | the only way to a model: mode, waiting line, time, and 3 USD a day |
| `standin.mjs` | the free stand-in for the model, also hostile, silent or talking nonsense |
| `situations/` | made-up messages with the expected decision; `run.mjs` says how to run them |

Tests: `node --test agents/test/*.test.mjs`, from the engine's folder. They cost nothing.

## Known limits

- **A flood of reports typed freely.** At most four calls go to the model at once. Every such report raises the question whether it may be about
  somebody's health, and these questions go ahead of all other work, in the order of their arrival. The real model took about 1.1 seconds for one
  (middle of 21 calls on 23 December 2026). So if 300 reports arrive together, about 36 are answered within 10 seconds. This is calculated, not
  measured. The others are given up and count as unsure: the boss gets the message about many reports. Only the word list picks out a report
  at once, and only if one of its words is in it.
- **The stand-in is not the model.** It shows that the parts work together, not how well a model decides. To the health question it says "no" only
  when it knows every word, so it sends more reports to a person than the real model would.
- **The real model has only been tested on made-up messages.** 40, 20 and 21 single ones, then 15 more written before the last change to the
  judge's prompt, and once 11 messages through the whole engine (`situations/chain.mjs`, 23 December 2026: 8 as expected, no missed illness). The
  instructions for stock have changed since the first two runs, so their results no longer describe the present state.
- **Speed depends on the machine.** From a message about a shortage to the request for a yes, the real model needs two calls one after the other,
  about 1.5 and 4 seconds. On a busy machine it took 8.9 to 20.1 seconds in all, ten times measured, because the engine waited for the disk.
- **A slow call is asked twice.** After 2.5 seconds (a question) or 5 seconds (a proposal) a second call starts beside the first, if one of the four
  places is free. Both are paid. In the log the one that wasn't needed ends as `agent.failed` with the result `not_needed`; that is no failure.
- **After a power cut** the record of costs can miss the calls of the last moments, a few cents. A process that is killed loses nothing.
- **French and Hindi sentences have not been read by a native speaker.** `patterns.yaml` says so, and every message carries the mark.
- **The recorded stock is one total for all medicines.** It can't show whether one of them is gone.
