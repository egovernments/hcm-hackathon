# server/brain

Claude. Takes a `VisitCapture` (transcript + frames + GPS) and returns a
`VisitResult`: which scenario this door was, whether the SOP was followed,
the household and individuals heard about, one delivery line and one
eligibility entry per child under 5, and the gaps to read back through the
earphone.

Sources of truth: `specs/smc-scenarios.md` for scenarios and the scripted
households; `specs/smc-campaign-config.md` for what HCM actually allows — it
wins where they differ (no redose record, no comment fields, skip reasons
closed/refused only).

`ANTHROPIC_API_KEY` is read in `env.ts` and nowhere else. It never reaches the
browser, never goes in the Dockerfile, and must never be logged — not in an
error message, not in a request dump.

## Surface

- `index.ts` — `analyseVisit(capture, previous?) → Promise<VisitResult>` and
  `filingBlockers(result) → string[]` (the confirm route's rule). `analyseVisit`
  never throws for a model problem; a missing API key throws.
- `log.ts` — what is logged about a failed AI call: status and code. A reply
  that fails validation logs one line in `analyse.ts`: step, attempt, code.
  Never the prompt, transcript or reply.
- `analyse.ts` — one engine's Claude call for a round: structured output, hand
  validation on top, one retry, then "not usable" (the caller answers with
  the safe "say Dastak done again" result).
- `compact.ts` — what Claude writes: short keys, SOP step ids with a one-letter
  status, child indexes, enums. The schema is built from the tenant config;
  the answer is expanded here into the facts `rules.ts` works on. The product
  due comes from the age bands, never from the model. The wait follows the
  number of tokens Claude writes, so do not add text fields lightly.
- `verify.ts` — two engines (`brain.verify` in the tenant config, off for kb):
  FAST answers the worker, THOROUGH keeps running and is checked at confirm.
  A blocking gap only THOROUGH saw refuses confirm with `lines.visit.oneMore`;
  if THOROUGH failed or timed out the visit is filed "unverified". Its results
  stay in memory, by visit id. **Off: the fast engine fails the eval** (see
  Known issues).
- `prompt.ts` — system prompt + user content, built from the tenant config,
  the SOP file and `config/speech-glossary.json` (`mishearings`). The system
  prompt is sent as one cached block (`cachedSystem`): keep anything that
  changes per visit out of it, or every call pays full price again.
- `frames.ts` — the frame budget, applied before the call: at most
  `frames.maxPerVisit` frames (evenly spaced, first and last always kept),
  each downscaled to `frames.longSidePx` on its long side (sharp). Both
  numbers live in the tenant config (8 / 768 px for kb), not in code.
- `schema.ts` — the facts the rules work on (`RawModelResult`) and
  `parseModelOutput`, which validates the expanded answer by hand. No field of
  it is read to the worker except names.
- `rules.ts` — decides every gap and builds every spoken line. Read-back order:
  "N things to fix.", each "Must fix:" line, "Reminders:" with at most 2
  advisory lines (once per visit, `remindersSpoken` rides along on the result),
  then the summary when all clear. No dose instruction is spoken in a household
  with a sick child.
- `merge.ts` — what may change between rounds: nothing is taken back. The
  larger member count stands unless a correction is quoted, people and
  "sick/fever" are not forgotten, a new name must appear in the transcript, and
  an open blocking step needs the words that did it.
- `breach.ts` — a sick child who was dosed: blocking until a referral is
  recorded. Shared with the confirm route and Dastak's own record.
- `wording.ts` — fills the fixed lines; only a name from the AI can enter one,
  and only if it looks like a name.
- `config.ts` — brain-typed view of the tenant config (campaign block, SPAQ 1
  and SPAQ 2 bands, vomiting/skip rules) without touching the shared loader.
  Also loads the SOP scenarios from `config/sops/<sop>.json` (named by the
  tenant's `sop` key) — the tenant file's own `sopScenarios` array stays
  empty, kept only because the shared loader requires the key.
- `timing.ts` — where a round's wait goes (image prep, Claude call with time
  to first token, rule code): milliseconds and token counts only. Recorded
  only when a sink is set; the eval sets one and prints the split.
- `env.ts` — the key, and the engine for a role (`engineFor`): model and
  thinking come from the tenant config (`brain.thorough`, `brain.fast`).
  `BRAIN_MODEL` and `BRAIN_THINKING` override the thorough engine for an eval
  run; `BRAIN_VERIFY=on|off` overrides the switch. `claude-sonnet-5-6` cannot
  run with thinking off or with a thinking budget (the API answers 400).

## How to add a campaign's SOPs

SOPs live in one file per campaign, `config/sops/<name>.json`. To stand up a
new campaign: copy `config/sops/smc.json`, edit the scenarios (id, cues,
requiredActions, messages, hcmOutcome), set each step's `ifMissed` to
`"blocking"` or `"advisory"`, and point the tenant config at it
(`"sop": "<name>"` in `config/tenants/<tenant>.json`). Blocking steps stop the
visit until fixed; advisory steps are read out once and never stop it. Every
step needs a unique `id` and a `spoken` line (no "Must fix:" prefix: code wraps
blocking lines in `lines.summary.mustFix`); the field and summary lines are
under `lines`. Optional step flags:
`speakOnlyIf`, `about`, `needs`, `whenSickChildDosed` (see `config.ts`). Keep
`"draft": true` until the wording is checked against the campaign's real SOP.
Name, age and member-count blocking is in `rules.ts`, not in SOP steps.

Since 22 Dec 2026 the SMC file marks "dose watched" and "give the health
talk" advisory: HCM has no delivery checklist for this campaign.

## How to run

Nothing runs standalone; S1's server imports `analyseVisit`. Needs
`ANTHROPIC_API_KEY` in the environment or `dastak/.env`.

## How to test

- `npm run test:brain` — no API, no key. Includes the fever wording, the
  dosed sick child, the four-members-three-names replay, the confirm route's
  422, the compact answer and the two engines (`verify.test.ts`).
- `npm run eval:brain` — H1–H11, `breach01` and `live01` against the real API,
  with the frames in `fixtures/frames/` (git-ignored; copy them in first). It
  prints where each round's wait goes. `-- --single` and `-- --verify` pick
  the mode; `--verify` scores the fast answer and lists every round where the
  thorough one disagrees on blocking gaps. Last runs 23 Dec 2026:
  - one engine, `claude-sonnet-5-6`: 13/13, round 2 6/6, avg 5.8 to 6.1 s,
    max 8.8 to 9.0 s;
  - two engines: fast `claude-haiku-5-5` without thinking 11/13, round 2 5/6,
    avg 2.7 to 2.8 s; thorough 13/13.
- `fixtures/` — H1–H11 from `specs/smc-scenarios.md` and `live01` from the
  first live visit. Round 2 is sent as the whole transcript so far, as the
  phone does.

## Status

Built, unit-tested and passing the live eval with one engine. The fixes, the
compact answer and the two-engine mode have not been tried on a phone. See
`docs/reports/2026-12-23-brain-fixes.md` and `docs/reports/2026-12-23-speed.md`.

## Known issues

- A referral alongside a delivery has not been written to the live sandbox.
- A wrong pack is read out, and HCM records the pack handed over. A pack that
  was neither heard nor seen is recorded as the one due for the age.
- A name the recogniser writes differently from the AI is treated as not said,
  and is asked for again.
- Latency: avg about 6 s, max about 9 s against the 8 s target. What is left
  is mostly thinking (about 2.8 s per call), which `claude-sonnet-5-6` cannot
  turn off. See `docs/reports/2026-12-23-speed.md`.
- Two engines are off: the fast engine reads a dosed feverish child as
  "referred, not dosed" (`breach01`) and an absent child as "head away"
  (`h10`) in every run. The thorough check catches the first at confirm, but
  the worker would first hear "all good". Do not switch `brain.verify` on
  until a fast engine passes `npm run eval:brain -- --verify` 13/13.
- With two engines on, a restart of the server forgets the thorough results
  in flight: those visits are filed "unverified".
- The household-level `HcmOutcome` has no `absent`: an absent-only visit
  summarises as `closed` and the hcm layer writes Unable to Deliver: absent
  from the per-child line (see kb.json `_hcmOutcomesComment`).
- `VisitIndividual.age` is years per the contract; infants come back
  fractional (9 months = 0.75). The hcm layer must keep the fraction or the
  SPAQ band is lost.
- `household.boundaryCode` is returned empty: the hcm layer fills it from the
  worker's assignment.
- Frames may contain people's faces. They go to Claude for analysis and must
  not be persisted to disk or logged; at most `frames.maxPerVisit` are sent,
  downscaled in memory (`frames.ts`).
- Eligibility `spaqRecently` is recorded as false when a child was dosed
  without the question being asked aloud — that follows the scripted SOP
  (H1's "correct answer" assumes it), but it is inferred, not heard.
