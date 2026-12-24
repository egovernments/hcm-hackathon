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
- `rules.ts` — decides every gap and builds every spoken line. One thing at a
  time (#314): while anything must be fixed, the read-back is "N things to
  fix." (N counts all of them) and the first two "Must fix:" lines, and no
  reminder. With nothing to fix, it is "Reminders:" and the first two
  reminders still open; one not acted on is read again with the next, and
  drops out only when the brain finds it covered. No line says how many are
  left, and nothing follows the reminders (the summary is empty then). "All
  good… Say Dastak confirm." only when nothing is left. The result also
  carries `mustFixOpen` (every must-fix, so confirm refuses on one not yet
  read), `remindersOpen` (every open reminder, in reading order) and
  `remindersHeard` (every reminder read at this door at least once; the phone
  sends its own list too, so a round that named nobody loses none). Reminders never block;
  `sop` still records every missed step for the supervisor. No dose instruction is spoken in a household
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
`speakOnlyIf`, `about`, `needs`, `whenSickChildDosed`, `partialSpoken` (see
`config.ts`). Keep
`"draft": true` until the wording is checked against the campaign's real SOP.
Name, age and member-count blocking is in `rules.ts`, not in SOP steps.

Since 22 Dec 2026 the SMC file marks "dose watched" and "give the health
talk" advisory: HCM has no delivery checklist for this campaign.

Since 23 Dec 2026 (#276) the SMC file has no "Say the next visit date" step
(the MVP is one visit). A dose is also taken from a clear photo of the right
pack being handed over plus the worker asking for it ("please give him the
dose"): the child is delivered, "dose watched" is partial, and its
`partialSpoken` line is read as a reminder: "Confirm {child} swallowed
today's dose." Neither the photo nor the words alone is enough.

Since 23 Dec 2026 (#298) nothing is read out when the photos show no pack
clearly. The brain runs at "Dastak done", once the pack has been handed over,
so "Hold the packs up to the camera" came too late to help. The model still
reports `ph.u`, and nothing reads it. The supervisor page's "no pack seen"
flag uses the dose evidence instead: the pack named, or "dose watched" or
"tablets handed over" covered or partial.

## How to run

Nothing runs standalone; S1's server imports `analyseVisit`. Needs
`ANTHROPIC_API_KEY` in the environment or `dastak/.env`.

## How to test

- `npm run test:brain` — no API, no key. Includes the fever wording, the
  dosed sick child, the four-members-three-names replay, the absent and
  no-outcome rules, the fever-unknown rule, Latin names (`latin.test.ts`) and
  the confirm route's 422.
- `npm run eval:brain` — H1–H11, `breach01` and `live01` to `live03` against
  the real API, with the frames in `fixtures/frames/` (git-ignored; copy them
  in first). It prints where each round's wait goes. Last run 23 Dec 2026
  (#276), `claude-sonnet-5-6`, 8 photos: 19/19 scenarios and outcomes, fields
  and names 100%, SOP misses 11/11, round 2 7/7, avg 6.1 s, max 8.1 s.
- `fixtures/` — H1–H11 from `specs/smc-scenarios.md`; `live01` to `live03`
  from phone test visits (`live02`: fever unanswered and no dose; `live03`:
  names in Hindi script); `dose01` to `dose03`, the three dose cases (said
  swallowed; handover photo plus "please give him the dose"; nothing said and
  no clear photo); `sick01`, fever said with no dose or referral (referral
  must-fix, no dose line). `dose02` and `dose03` carry a synthetic drawing (no
  people) in `capture.frames`, so they need no copied photos. Round 2 is sent as the whole transcript so far, as
  the phone does.

## Rules the code decides, not the model

- **Absent** only when the model quotes transcript words saying the child is
  not at home, and the words are really there (`merge.ts`). Otherwise the
  child is at home with nothing said (`pending`, compact code `no`): no
  delivery line in the result, and a blocking gap (`lines.fields.outcome`).
  A sick or feverish child never gets that dose line: the referral must-fix
  covers them, and the SOP's referral line is added when the step is not
  already open (the model picked another scenario). Confirm does the same.
- **Fever unknown** (not asked, or asked and not answered) blocks for every
  child under five who is at home and not refused or referred. The line asks
  only for what is missing: the eligibility step's line when neither "well"
  nor fever was answered, `lines.fields.fever` when only fever is missing.
  On a later round the gap closes only with the words that answered it.
- **SOP list and delivery lines agree**: a step marked `speakOnlyIf:
  dose_given` is left out of the list when no child was dosed.
- **Names in Latin letters** (`latin.ts`): Devanagari is transliterated in
  code; any other non-Latin script is refused and the model is asked again.
- `filingBlockers` applies the first three again at confirm, so a result
  that claims to be clear is still refused: a child under five with no
  delivery line, a dose with no fever answer, a dose step covered with no dose.

## Status

Built, unit-tested and passing the live eval. The fixes from the 23 Dec phone
tests have not been tried on a phone. See
`docs/reports/2026-12-23-phone-test-fixes.md`.

## Known issues

- "Dose watched" is one step for the household, so with two dosed children
  the confirm-swallowed reminder names both, even if one was heard
  swallowing. It is a reminder only.
- The photo-handover rule was checked with a drawn pack handover, not a phone
  photo of a real handover.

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
- Only Devanagari is transliterated in code. A name in another script
  (Kannada, for one) depends on the model writing it in Latin letters; if it
  does not after one retry, the worker hears "say Dastak done again". In such
  a transcript a name cannot be checked against what was said, so it is kept.
- Ages and corrected counts said in another script are not recognised by the
  round-2 checks (`ageSaid`, `correctedCount`), which read Latin digits and
  English number words.
- "Not at home" is taken on the model's quote being in the transcript; code
  does not judge what the quoted words mean.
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
