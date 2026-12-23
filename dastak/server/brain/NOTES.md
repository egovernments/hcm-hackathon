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
- `analyse.ts` — the one Claude call per round: structured output, hand
  validation on top, one retry, then a safe "say Dastak done again" result.
- `prompt.ts` — system prompt + user content, built from the tenant config,
  the SOP file and `config/speech-glossary.json` (`mishearings`). The system
  prompt is sent as one cached block (`cachedSystem`): keep anything that
  changes per visit out of it, or every call pays full price again.
- `frames.ts` — the frame budget, applied before the call: at most
  `frames.maxPerVisit` frames (evenly spaced, first and last always kept),
  each downscaled to `frames.longSidePx` on its long side (sharp). Both
  numbers live in the tenant config (8 / 768 px for kb), not in code.
- `schema.ts` — the model output schema and `parseModelOutput`. Claude returns
  facts only: people, per-child lines, step ids with status and a transcript
  quote. No field of it is read to the worker except names. Note: nullable
  enums must be `anyOf: [{enum}, {type: null}]`.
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
- `env.ts` — key + model. Model defaults to `claude-sonnet-5-6` per the build
  plan; override with `BRAIN_MODEL`. Verified live against the API.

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

- `npm run test:brain` — no API, no key. 40 tests, including the fever
  wording, the dosed sick child, the four-members-three-names replay and the confirm route's 422.
- `npm run eval:brain` — H1–H11 plus `live01` against the real API, with the
  frames in `fixtures/frames/` (git-ignored; copy them in first). It prints
  where each round's wait goes. Last run 23 Dec 2026, `claude-sonnet-5-6`,
  cached prompt, 6 photos: 13/13 scenarios and outcomes, fields and names
  100%, SOP misses 6/6, round 2 6/6, avg 7.3 to 7.6 s, max 11.5 to 12.5 s.
- `fixtures/` — H1–H11 from `specs/smc-scenarios.md` and `live01` from the
  first live visit. Round 2 is sent as the whole transcript so far, as the
  phone does.

## Status

Built, unit-tested and passing the live eval. The fixes have not been tried on
a phone. See `docs/reports/2026-12-23-brain-fixes.md`.

## Known issues

- A referral alongside a delivery has not been written to the live sandbox.
- A wrong pack is read out, and HCM records the pack handed over. A pack that
  was neither heard nor seen is recorded as the one due for the age.
- A name the recogniser writes differently from the AI is treated as not said,
  and is asked for again.
- Latency: about 6 s average, about 9 s worst (the four-child household)
  against the 8 s target, after the compact answer. The wait is the Claude
  call, about 1.2 s plus 5.5 ms per output token, thinking included; Sonnet
  5.6 cannot run without thinking. See `docs/reports/2026-12-23-speed.md`.
- A two-engine verify mode (fast Haiku 5.5 answer first, Sonnet 5.6 check at
  confirm) was tried and failed the eval gate: the fast engine scored 11/13.
  It is not in this code. It is parked as commit 1cd1f30 on `dastak-speed`, issue
  #176, which lists what must be fixed before it is used.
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
