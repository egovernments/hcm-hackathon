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
- `log.ts` — the only thing logged about a failed AI call: status and code,
  never the prompt, transcript or reply.
- `analyse.ts` — the one Claude call per round: structured output
  (`output_config.format` pins the JSON schema), hand validation on top, one
  retry quoting the parse error, then a safe "say Dastak done again" result.
- `prompt.ts` — system prompt + user content, built entirely from
  `config/tenants/kb.json` plus the SOP file it points at. Deterministic per
  config, so it prompt-caches.
- `frames.ts` — the frame budget, applied before the call: at most
  `frames.maxPerVisit` frames (evenly spaced, first and last always kept),
  each downscaled to `frames.longSidePx` on its long side (sharp). Both
  numbers live in the tenant config (8 / 768 px for kb), not in code.
- `schema.ts` — the model output schema and `parseModelOutput`. Note:
  nullable enums must be `anyOf: [{enum}, {type: null}]` — the API rejects
  `type: ['string','null']` combined with `enum`.
- `rules.ts` — deterministic enforcement of every gap promise: the blocking
  whitelist (mandatory voice fields, SOP steps marked `ifMissed: "blocking"`
  in the SOP file), optional fields never gap, at most 3 advisory gaps
  spoken, round-2 dedupe, allClear. Nothing about which steps block lives in
  code.
- `config.ts` — brain-typed view of the tenant config (campaign block, SPAQ 1
  and SPAQ 2 bands, vomiting/skip rules) without touching the shared loader.
  Also loads the SOP scenarios from `config/sops/<sop>.json` (named by the
  tenant's `sop` key) — the tenant file's own `sopScenarios` array stays
  empty, kept only because the shared loader requires the key.
- `env.ts` — key + model. Model defaults to `claude-sonnet-5-6` per the build
  plan; override with `BRAIN_MODEL`. Verified live against the API.

## How to add a campaign's SOPs

SOPs live in one file per campaign, `config/sops/<name>.json`. To stand up a
new campaign: copy `config/sops/smc.json`, edit the scenarios (id, cues,
requiredActions, messages, hcmOutcome), set each step's `ifMissed` to
`"blocking"` or `"advisory"`, and point the tenant config at it
(`"sop": "<name>"` in `config/tenants/<tenant>.json`). Blocking steps stop the
visit until fixed; advisory steps are read out once and never stop it. Keep
`"draft": true` until the campaign's real SOP replaces the wording. Name and
age blocking comes from the tenant's `mandatoryFields`, not from SOP steps.

Since 22 Dec 2026 the SMC file marks "dose watched" and "give the health
talk" advisory: HCM has no delivery checklist for this campaign.

## How to run

Nothing runs standalone; S1's server imports `analyseVisit`. Needs
`ANTHROPIC_API_KEY` in the environment or `dastak/.env`.

## How to test

- `npm run test:brain` — no API, no key: contract parsing (including
  per-child index bounds), gap cap, blocking whitelist, round-2 merging,
  the frame budget, retry/fallback with a faked model call. 17 tests.
- `npm run eval:brain` — the 11 scripted households against the real API.
  Last full run (22 Dec 2026, `claude-sonnet-5-6`, after the frame budget
  and the advisory checklist steps): scenarios 11/11, hcmOutcome 11/11,
  mandatory fields 100%, names 100%, SOP misses 4/4 (H2's health talk now
  advisory), per-child line failures 0, optional-field gaps 0, round 2 4/4;
  response time avg 8.2 s / max 11.6 s against the 8 s target — the only
  miss. The fixtures carry no frames yet, so the frame budget does not show
  up in these times; it starts paying once the filmed handover frames land.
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

- Latency: avg 8.2 s, max 11.6 s (six-person household) on frameless
  fixtures. `effort: "low"` is already set and `thinking: disabled` is
  rejected by this model. The frame budget (8 frames, 768 px, in config)
  caps the image cost once real frames arrive; for the text side the next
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
  not be persisted to disk or logged; at most `frames.maxPerVisit` are sent,
  downscaled in memory (`frames.ts`).
- Eligibility `spaqRecently` is recorded as false when a child was dosed
  without the question being asked aloud — that follows the scripted SOP
  (H1's "correct answer" assumes it), but it is inferred, not heard.
