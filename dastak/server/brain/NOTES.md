# server/brain

Claude. Takes a `VisitCapture` (transcript + frames + GPS) and returns a
`VisitResult`: which scenario this door was, whether the SOP was followed,
the household and individuals heard about, the delivery, and the gaps to read
back through the earphone.

`ANTHROPIC_API_KEY` is read in `env.ts` and nowhere else. It never reaches the
browser, never goes in the Dockerfile, and must never be logged — not in an
error message, not in a request dump.

## Surface

- `index.ts` — `analyseVisit(capture, previous?) → Promise<VisitResult>`.
  The only export anyone else needs. Never throws for a model problem; a
  missing API key throws (operator misconfiguration).
- `analyse.ts` — the one Claude call per round: structured output
  (`output_config.format` pins the JSON schema), hand validation on top, one
  retry quoting the parse error, then a safe "say Dastak complete again"
  result.
- `prompt.ts` — system prompt + user content, built entirely from
  `config/tenants/kb.json`. Deterministic per config, so it prompt-caches.
- `schema.ts` — the model output schema and `parseModelOutput`, the strict
  parser the retry and the unit tests lean on.
- `rules.ts` — deterministic enforcement of every gap promise: the blocking
  whitelist (mandatory voice fields, `blockingIfMissed` SOP lines), optional
  fields never gap, at most 3 advisory gaps spoken, round-2 dedupe, allClear.
- `config.ts` — brain-typed view of the tenant config (campaign block, SPAQ
  age bands, per-field applicability) without touching the shared loader.
- `env.ts` — key + model. Model defaults to `claude-sonnet-5-5` per the task
  brief; override with `BRAIN_MODEL` (note: the published catalog id is
  `claude-sonnet-5`, so set `BRAIN_MODEL=claude-sonnet-5` if the API 404s).

## How to run

Nothing runs standalone; S1's server imports `analyseVisit`. Needs
`ANTHROPIC_API_KEY` in the environment or `dastak/.env`.

## How to test

- `npm run test:brain` — no API, no key: contract parsing, gap cap, blocking
  whitelist, round-2 merging, retry/fallback with a faked model call.
- `npm run eval:brain` — all 8 fixtures against the real API. Prints scenario
  accuracy (target 8/8), mandatory fields (100%), names (90%+), SOP misses
  caught (7/8), optional-field gaps (0), and per-visit latency (< 8 s).
- `fixtures/` — 8 scripted visits: each scenario twice (SOP followed / a
  required step missed), one child outside 3–59 months, one recipient name
  fixed in round 2, one visit with "okay"/"same" as ordinary speech.
  `fixtures/frames/` is empty pending the filmed handovers; the eval picks up
  `frames/<fixture>-*.jpg` automatically when they land.

## Status

Built, unit-tested, **eval not yet run** — no `ANTHROPIC_API_KEY` in this
environment. See `docs/reports/2026-12-22-s4-brain.md`.

## Known issues

- Scenario detection is only as good as the DRAFT SMC SOPs in
  `config/tenants/kb.json`. Those are placeholders, not a real campaign SOP.
- The task brief pins model `claude-sonnet-5-5`, which is not in the published
  model catalog (`claude-sonnet-5` is). Until the eval runs against the live
  API this stays as configured; flip `BRAIN_MODEL` if it 404s.
- `VisitIndividual.age` is years per the contract; infants come back
  fractional (7 months ≈ 0.58). The hcm layer converting to `dateOfBirth`
  must keep the fraction or SMC banding precision is lost.
- `household.boundaryCode` is returned empty: the brain has no boundary
  source; the hcm layer must fill it from the worker's assignment.
- Frames may contain people's faces. They go to Claude for analysis and must
  not be persisted to disk or logged; only the first 8 are sent.
- Latency budget: `effort: "low"` keeps the single call fast, but the < 8 s
  target is unverified until the eval runs.
