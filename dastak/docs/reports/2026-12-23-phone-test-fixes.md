# Brain fixes from the phone tests, 23 Dec 2026

Issue #197, branch `dastak-brain-fixes`.

## Result

| | Before | Now |
| --- | --- | --- |
| Eval, fixtures correct | 13/13 | 15/15 (the 13, plus the two phone visits), 2 runs |
| Eval, round 2 | 6/6 | 7/7, 2 runs |
| Round 1 average | 6.0 s | 6.0 / 6.2 s |
| Round 1 worst | 9.0 s | 9.0 / 9.9 s |
| Round 2 average | 5.9 s | 6.3 / 6.0 s |
| Output tokens, round 1 | 809 | 808 / 829 |

Both phone visits now give the right result. The wait is unchanged on average;
the worst case was 9.0 s in one run and 9.9 s in the other (the four-child
household both times), against the 8 s target. The prompt grew by about 500
tokens, all of it cached.

**The failed "Dastak confirm" is explained and fixed.** The sandbox cannot
read the task status `BENEFICIARY_ABSENT`; an absent child is now filed as
`NOT_ADMINISTERED`. See "Dastak confirm failed four times" below.

**PR #158 is not merged.** The request said it was; GitHub shows it open. The
brain fixes need the compact answer schema, so this branch merges
`dastak-speed` into itself, and its PR shows the #158 commits too until #158
is merged.

## The 15:25 visit (baby at home, fever unanswered, no dose)

What it said then: round 1 asked "is Dia well or has any fever" although
"well" was answered; round 2 marked the baby absent and said "All good".

What it says now (eval fixture `live02`, both runs):

- Round 1: "Two things to fix. Must fix: ask if Dia has any fever. Must fix:
  say if Dia was given today's dose, or why not." Then one reminder (the
  next visit date).
- Round 2, after more unrelated talk: the same two lines. No delivery line, not
  absent, not all clear.

## The 13:28 visit (names in Hindi script)

Eval fixture `live03`: the names come out as Suresh, Lakshmi, Arjun, and the
result is the same as H1. The eval now fails any fixture whose names or spoken
lines hold non-Latin letters.

## The five fixes

1. **Absent needs the transcript's word** (01634ff). The model must quote the
   words that say the child is not at home, and code checks they are in the
   transcript. Without them the child counts as at home with nothing said: no
   delivery line, and a blocking gap. New fixed line `lines.fields.outcome`:
   "say if {child} was given today's dose, or why not." It is a question to
   the worker, not an instruction to dose, so it is safe for a sick child.
2. **Fever unknown blocks** (40841dd). For every child under five who is at
   home and not refused or referred. Code decides it from the recorded
   answers, not from the model's reading of the SOP step.
3. **Ask only for what is missing** (40841dd, same commit: the rule and its
   wording are one piece of code). New fixed line `lines.fields.fever`: "ask
   if {child} has any fever." The older "well or has any fever" line is said
   only when neither was answered.
4. **SOP list and delivery lines agree** (f4b120b). A step about a given dose
   is left out of the list when no child was dosed.
5. **Names in Latin letters** (b3cbdc2). The prompt asks for it; Devanagari
   that still arrives is transliterated in code; any other script is refused
   and the model is asked again. A non-Latin name is never read aloud.

The confirm route applies 1, 2 and 4 again, so a result that claims to be
clear is still refused (422, fixed line) when a child under five has no
delivery line, a dose has no fever answer, or a dose step is "covered" with no
dose.

All spoken lines are fixed templates in `config/sops/smc.json`. `contracts/`,
`web/voice` and `web/visit` are untouched.

## "Dastak confirm" failed four times at 15:25

**Cause:** saving a child as `BENEFICIARY_ABSENT` fails against the live
sandbox, every time. HCM answers HTTP 400, "task.status must not be null".
The sandbox lists that status in its own no-resource rule, but its task model
cannot read it, so the status arrives as null.

**How it was found:** `npm run test:hcm` with the absent household (H10) added
to phase C reproduced it. A new check, e. (6), then asked the sandbox which
no-resource statuses it can read, without writing anything:

| Readable | Not readable |
| --- | --- |
| `BENEFICIARY_REFUSED`, `NOT_ADMINISTERED`, `ADMINISTRATION_FAILED`, `CLOSED_HOUSEHOLD` | `BENEFICIARY_ABSENT`, `BENEFICIARY_DIED`, `BENEFICIARY_MIGRATED` |

**Fix** (inside `server/hcm`, own commit with a test): an absent child is
filed as a `NOT_ADMINISTERED` task with no resources. Every task now also
carries `outcome` (delivered, refused, absent) in its additional fields, so an
absent child can be told apart in HCM. Dastak's own record still says absent.

**After the fix:** `npm run test:hcm` passes 71 of 71. H10 writes, is found
again with a `NOT_ADMINISTERED` task and no resources, and a second send
creates nothing new.

`NOT_ADMINISTERED` was my choice among the four readable statuses: it says a
dose was not given without saying the family refused or the house was closed.
If the campaign's reports need absent children under another status, it is
one line in `TASK_STATUS_BY_LINE` (`server/hcm/write.ts`).

The four failed saves at 15:25 will have left that visit's household, members
and beneficiary in the sandbox without a task. I did not look for or change
them.

## Changes you did not ask for

- The confirm route also refuses the three cases above (it shares
  `filingBlockers` with the brain).
- The eval's Latin-letters check runs on every fixture.
- Landmarks in Devanagari are transliterated too.
- `test:hcm`'s offline confirm check and `server/visit/revisit.test.ts` now
  give their dosed children a fever answer, because confirm requires one.

## Assumptions and limits

- The 15:25 fixture holds only the key lines quoted in the request, not the
  testers' unrelated talk. Its round 2 is unrelated talk I wrote.
- The names in both fixtures are taken as the testers' role-play names.
- Only Devanagari is transliterated in code. For another script (Kannada, for
  one) the result depends on the model; if it does not comply after one retry
  the worker hears "say Dastak done again".
- A fever answer or an age said in another script is read by the model, but
  the round-2 word checks in code read English only.
- "Not at home" rests on the model's quote being in the transcript. Code does
  not judge what the quoted words mean.
- Not tried on a phone.

## Checks

`npm run lint`, `npm run typecheck`, `npm test` pass (242 passed, 2 skipped).
`npm run test:hcm` against the sandbox: 71 passed, 0 failed.
`npm run eval:brain` twice: 15/15, round 2 7/7.
