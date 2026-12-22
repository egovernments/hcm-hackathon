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

- `index.ts` — `analyseVisit(capture, previous?) → Promise<VisitResult>`.
  The only export anyone else needs. Never throws for a model problem; a
  missing API key throws (operator misconfiguration).
- `analyse.ts` — the one Claude call per round: structured output
  (`output_config.format` pins the JSON schema), hand validation on top, one
  retry quoting the parse error, then a safe "say Dastak done again" result.
- `prompt.ts` — system prompt + user content, built entirely from
  `config/tenants/kb.json`. Deterministic per config, so it prompt-caches.
- `schema.ts` — the model output schema and `parseModelOutput`. Note:
  nullable enums must be `anyOf: [{enum}, {type: null}]` — the API rejects
  `type: ['string','null']` combined with `enum`.
- `rules.ts` — deterministic enforcement of every gap promise: the blocking
  whitelist (mandatory voice fields, `blockingIfMissed` SOP lines), optional
  fields never gap, at most 3 advisory gaps spoken, round-2 dedupe, allClear.
- `config.ts` — brain-typed view of the tenant config (campaign block, SPAQ 1
  and SPAQ 2 bands, vomiting/skip rules) without touching the shared loader.
- `env.ts` — key + model. Model defaults to `claude-sonnet-5-6` per the build
  plan; override with `BRAIN_MODEL`. Verified live against the API.

## How to run

Nothing runs standalone; S1's server imports `analyseVisit`. Needs
`ANTHROPIC_API_KEY` in the environment or `dastak/.env`.

## How to test

- `npm run test:brain` — no API, no key: contract parsing (including
  per-child index bounds), gap cap, blocking whitelist, round-2 merging,
  retry/fallback with a faked model call. 14 tests.
- `npm run eval:brain` — the 11 scripted households against the real API.
  Last full run (22 Dec 2026, `claude-sonnet-5-6`): scenarios 11/11,
  hcmOutcome 11/11, mandatory fields 100%, names 100%, SOP misses 4/4,
  per-child line failures 0, optional-field gaps 0, round 2 4/4; response
  time avg 8.2 s / max 11.7 s against the 8 s target — the only miss.
- `fixtures/` — H1–H11 from `specs/smc-scenarios.md` (H12–H15 are not brain
  fixtures: skip, revisit, duplicate-prompt and cancel are voice-flow work).
  H2/H4/H6/H8 are 2-round visits. H1/H4 carry "okay", H9 "done"/"same",
  H11 "same" as ordinary speech. `fixtures/frames/` is empty pending the
  filmed handovers; the eval picks up `frames/<fixture>-*.jpg` automatically.

## Status

Built, unit-tested (14/14) and **eval passing against the live API** except
the latency average (8.2 s vs 8 s). See
`docs/reports/2026-12-22-s4-brain.md`.

## Known issues

- Latency: avg 8.2 s, max 11.7 s (six-person household). `effort: "low"` is
  already set and `thinking: disabled` is rejected by this model; the next
  levers are trimming the sop echo or capping `max_tokens`.
- The household-level `HcmOutcome` has no `absent`: an absent-only visit
  summarises as `closed` and the hcm layer writes Unable to Deliver: absent
  from the per-child line (see kb.json `_hcmOutcomesComment`).
- `VisitIndividual.age` is years per the contract; infants come back
  fractional (9 months = 0.75). The hcm layer must keep the fraction or the
  SPAQ band is lost.
- `household.boundaryCode` is returned empty: the hcm layer fills it from the
  worker's assignment.
- Frames may contain people's faces. They go to Claude for analysis and must
  not be persisted to disk or logged; only the first 8 are sent.
- Eligibility `spaqRecently` is recorded as false when a child was dosed
  without the question being asked aloud — that follows the scripted SOP
  (H1's "correct answer" assumes it), but it is inferred, not heard.
