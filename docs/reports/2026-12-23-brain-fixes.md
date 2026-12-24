# Visit brain: fixes from the first live visit (23 Dec 2026)

Branch `s4-brain`, committed locally and not pushed. Not yet tried on a phone.

## What was wrong and what changed

| Problem | Change |
| --- | --- |
| The earphone merged two SOP messages into wrong advice about fever and dosing | The AI reports facts only. Code builds every line from fixed wording in `config/sops/smc.json`. |
| Four members, three names: round 2 lowered the count and saved three people | Round 2 can only add facts. Fewer names than members is blocking. The confirm route refuses it (422, nothing written). |
| Must-fix and reminder lines were mixed | "N things to fix.", the "Must fix:" lines, then "Reminders:" (at most 2, once per visit). |
| "doors" and "the stuck" were misheard | The glossary's known mishearings are in the prompt. |
| `test:brain` failed on Node 24; bad AI replies were not logged; `SUBMISSION.md` said "okay" files a visit | All three fixed. |

## Follow-ups (same day)

**Sick child who was given the dose.** The visit is blocked with one fixed line
until the worker records a referral for that child (reason child sick). Advice
to visit a clinic does not count. It is then filed as dose delivered plus
referral, and Dastak's own record carries `sop_breaches: ["sick child dosed"]`
for the supervisor. The confirm route refuses it without the referral. This
needed small changes to `server/hcm/write.ts` and `server/db/visits.ts`.

**Three new checks.** Wrong pack, count mismatch and unclear photos now have
fixed reminders. The AI did not report these before, so it now reports the pack
handed over, the number of doses seen and whether the photos are clear.

## Eval

Run after the follow-ups: `claude-sonnet-5-6`, H1 to H11 with frames, plus the
live visit and the dosed sick child (transcript only).

| Measure | Result | Target |
| --- | --- | --- |
| Scenario and HCM outcome | 13/13 | 13/13 |
| Mandatory fields, names | 100% | 100%, 90%+ |
| SOP misses caught | 6/6 | 5/6 |
| Per-child line failures, optional-field gaps | 0 | 0 |
| Round 2 | 6/6 | |
| Response time | average 7.5 s, maximum 11.4 s | under 8 s |

`npm run test:brain`: 40/40. `test:hcm` was not run, because it writes to the
shared sandbox, so **a referral for an already dosed child has only been written
to the fixture client, not to HCM.**

H1, H5, H6, H9 and H11 now also hear "hold the packs up to the camera". The H1
frames show no medicine pack clearly; the others were not inspected.

## Assumptions to check

- A single must-fix line is still preceded by "One thing to fix.". In the
  four-member case the worker hears that, then "Must fix: say the fourth
  person's name.", and nothing else.
- "Reminders once per visit" means one reminders section, of at most two. Order:
  wrong pack, count mismatch, SOP reminders, unclear photos.
- The three new lines start "Reminder:", as written, and follow the
  "Reminders:" heading, so the word is heard twice.
- With any sick child in the household, no SOP dose instruction is read. The
  wrong-pack line is still read for a healthy sibling, never for the sick child.
- "has fever" is used when fever was said; otherwise "is sick".
- Only words saying the dose was not given take a delivery back.
- A correction lowers the member count only if the words include something like
  "only" or "actually", the number, and "people", "members" or "live".

## Decisions needed

1. **Wrong pack:** the reminder is read, but HCM still records the pack due for
   the age. Should it record the pack handed over?
2. **Head away, adult unnamed (H6):** the worker hears two must-fix lines for
   the same person (recipient's name, and third person's name).

## Spoken lines for Sanjana to review

All are `"draft": true` in `config/sops/smc.json`. Please check them against
the WHO SMC field guide. `{child}` is the child's name, or "the child".

### normal_delivery

| Step id | Type | Line the worker hears | Silent when |
| --- | --- | --- | --- |
| `normal.ask_household` | reminder | Ask who lives here, with every name, and the age in months of each child under five. |  |
| `normal.eligibility` | must fix | Must fix: ask if {child} is well or has any fever. |  |
| `normal.watch_dose` | reminder | Watch {child} take today's dose. | no child was dosed, or any child is sick |
| `normal.handover` | reminder | Hand over the tablets for days two and three. | no child was dosed, or any child is sick |
| `normal.health_talk` | reminder | Give the health talk. |  |
| `normal.msg_fever` | reminder | Tell the family to get care for any fever, because the medicine does not stop all malaria. |  |
| `normal.msg_share` | reminder | Tell the family not to share the medicine. | no child was dosed, or any child is sick |
| `normal.msg_blister` | reminder | Ask the family to keep the empty blister packs. | no child was dosed, or any child is sick |
| `normal.msg_next_visit` | reminder | Tell the family the next visit date. |  |
| `normal.msg_vomiting` | reminder | Tell the family, if the child vomits within thirty minutes of a dose, rest ten minutes, then repeat that dose. | no child was dosed, or any child is sick |

### refusal

| Step id | Type | Line the worker hears | Silent when |
| --- | --- | --- | --- |
| `refusal.reason` | must fix | Must fix: ask why the family refused. |  |
| `refusal.counsel` | reminder | Listen without arguing and answer the family's worry. | any child is sick |
| `refusal.respect` | reminder | Respect the family's decision. |  |
| `refusal.msg_side_effects` | reminder | Say side effects are usually mild, like a little vomiting or tiredness, and that you stay to watch. | any child is sick |
| `refusal.msg_benefit` | reminder | Say the medicine is free and protects the child from malaria through the rainy season. | any child is sick |
| `refusal.msg_later` | reminder | Say the family can say yes at the next visit, or ask at the health facility. | any child is sick |

### head_of_household_away

| Step id | Type | Line the worker hears | Silent when |
| --- | --- | --- | --- |
| `away.confirm_caregiver` | reminder | Check that the adult here is the child's caregiver. |  |
| `away.recipient` | must fix | Must fix: say the name of the adult who received the medicine. |  |
| `away.watch_dose` | reminder | Watch {child} take today's dose. | no child was dosed, or any child is sick |
| `away.health_talk` | reminder | Give the health talk and ask the adult to pass it on. |  |
| `away.msg_pass_on` | reminder | Ask the adult to pass the messages to the head of the household. |  |

### health_referral

| Step id | Type | Line the worker hears | Silent when |
| --- | --- | --- | --- |
| `referral.hold_dose` | must fix | Must fix: {child} is sick and must not have the medicine today. Hold the dose and refer. |  |
| `referral.record` | must fix | Must fix: record the referral for {child}, with the reason. |  |
| `referral.tell_where` | reminder | Tell the family which health facility to go to, and when. |  |
| `referral.msg_resume` | reminder | Tell the family the child can be seen again at the next visit, once cleared. |  |

### Sick child given the dose (must fix)

`{them}` is him, her or them.

| Case | Line |
| --- | --- |
| fever | Must fix: {child} has fever and was given the dose. Refer {them} to the health facility now. |
| sick, no fever | Must fix: {child} is sick and was given the dose. Refer {them} to the health facility now. |

### Checks (reminders)

| Check | Line |
| --- | --- |
| wrong pack | Reminder: {child} is {months} months, {he} needs {product}. |
| wrong pack, gender not said | Reminder: {child} is {months} months and needs {product}. |
| count mismatch | Reminder: {children} due, {doses} seen. (for example "3 children due, 2 doses seen.") |
| unclear photos | Reminder: hold the packs up to the camera. |

### Missing details (always must fix)

| Field | Line |
| --- | --- |
| memberCount | Must fix: say how many people live here. |
| headName | Must fix: say the name of the head of the household. |
| name | Must fix: say the {ordinal} person's name. |
| names | Must fix: say the names of the other {count} people. |
| age | Must fix: say {child}'s age in months. |

### Headings and summary

| Key | Line |
| --- | --- |
| reminders | Reminders: |
| allGood | All good. |
| memberOne | one member |
| membersMany | {count} members |
| dosedNone | no child dosed |
| dosedOne | one child dosed |
| dosedMany | {count} children dosed |
| refused | refusal recorded |
| referredOne | one referral |
| referredMany | {count} referrals |
| absentOne | one child absent |
| absentMany | {count} children absent |
| confirm | Say Dastak confirm. |
| fixOne | One thing to fix. |
| fixMany | {count} things to fix. |

Fallback when the visit cannot be processed: "I could not process this visit. Please say Dastak done again."

### Outside this file

The confirm route and the phone app have their own fixed lines (for example
"How old is the child, in months?" and save failures). No AI text is in them;
they were not changed.

## Other notes

- `server/visit/route.ts` changed only to use the brain's filing rule.
- `referral.hold_dose` is now recorded as missed for a dosed sick child, and the
  line above is spoken in its place.
- `SUBMISSION.md` still has older statements (the read-back example, Web Speech
  API, build status) that were outside this task.
- Final responsibility for the wording and the campaign rules stays with the
  team; the AI's reading of a visit can still be wrong.
