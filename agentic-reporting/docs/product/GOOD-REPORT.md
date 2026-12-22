# What makes a good campaign report

For a person or a writing agent. Score every report before it's sent.

## By reader

| Reader | They need to know | Length | Leave out |
|---|---|---|---|
| **Supervisor** | Which facility first, what to check | One phone screen, then detail. About 200 words | Other areas, method, history |
| **District officer** | The result, the worst places, who checks what | 1 to 2 pages | State comparisons, unless asked |
| **State or national manager** | On target or not, the three places that explain most of the gap, who acts | 1 page, details behind | Facility tables |
| **Partner** | A figure to quote, how it's counted, what it leaves out | 2 to 4 pages | Data quality, sync, anything about staff |
| **Analyst** | Every number, formula and gap | An Excel file or a dashboard | Long text |

## The rules

1. **Answer first.** Line one: who, how much, of which target.
2. **Status and target, always named.** "Moderate" is not enough. "82% of the day's target" is.
3. **One message per chart,** written as its heading: "Most of the fall came in cycle 3". No finding? Use a table, or cut it.
4. **Every number has a source:** what was counted, out of how many, for which place and dates.
5. **The same number is the same everywhere.** If two differ, say what each counts.
6. **Causes before symptoms, and only if recorded.** "Medicine ran out for 4 days", then "reached 39%". Never guess why.
7. **Say what to do next:** a place, a thing to check, a role. Words like "strengthen supervision" don't count.
8. **Say what's missing,** near the number it affects.
9. **Say it once.**

## Rubric: 20 points

Score each 0, 1 or 2. "Half" is 1.

| # | Check | Full marks (2) | Half (1) | How an agent checks |
|---|---|---|---|---|
| 1 | Answer first | First sentence has place, result and target | Answer is on page 1 | Find all three in sentence 1 |
| 2 | Target named | Every percentage says of what | The main ones do | List each % and its target. Any without one? |
| 3 | Words match numbers | "Passed", "fell" and "most" are all true | One loose word | Test each word against its figures |
| 4 | Status right | Word fits our bands, taken from the data | Right, but the band isn't explained | Recompute it |
| 5 | One number, one value | No figure appears with two values | Differences are explained | Group figures by measure, place and dates |
| 6 | Traceable | Each has a count, dates and formula within one step | Formula list only | Each figure maps to a query |
| 7 | One message per chart | Every heading is a finding, and true | Some are topics | Heading contains a claim. Recheck it |
| 8 | What to do next | Each problem has a place, a check and a role | Two of three | Look for all three |
| 9 | Gaps are shown | Missing phones, no target and small numbers are stated beside the figure | Listed at the end | Compare with the data's own warnings |
| 10 | Right length | Fits the reader's row above | Up to half as long again | Count words and pages |

**16 or more:** a person may send it. **11 to 15:** fix it first. **10 or less:** start again.

**Stop, whatever the score:**
- a word that contradicts its number (check 3 is 0);
- one figure with two values and no reason (check 5 is 0);
- a number that isn't in the data;
- a personal detail, or a partner version with something partners may not see;
- a cause stated as fact that nobody recorded.

An agent scores its own draft, shows the score and lists what it couldn't check. **It never sends.** Checks 2 to 6 can be tested by rules, so use rules. Don't ask a language model to judge arithmetic.

## Two examples

All figures and places are invented. The mistakes are of the kinds that daily reports make.

### 1. The wrong target, and a word that isn't true

> **Before.** *Conclusion.* On Day 1 the campaign surpassed its overall target of 40,000, with cumulative coverage of 82.0%. Teams performed well and efforts should be sustained.

What's wrong: 82% doesn't surpass anything. 40,000 is one day's target. "Cumulative" should be against all four days. Nothing to do next.

> **After.** **On Day 1, teams gave 32,800 treatments: 82% of the day's target of 40,000 (Moderate).**
> That is 20.5% of the whole campaign's target of 160,000. Day 1 of 4 needed 25%.
> **Look first at Marla district:** 61% of its day's target (Low). Two of its nine facilities sent nothing. Ask their supervisors to sync the phones before calling it low.
> *Data up to 5 May, 18:00. Counted as treatments recorded ÷ target.*

Before scores 1 of 20 and hits a stop rule. After scores 19: it could still say what "Moderate" means.

### 2. Two values for one thing, and one place listed twice

> **Before.** Synced by 17:00: 540 phones (page 2). Synced by 17:00: 604 phones (page 7).
>
> | District | Treated | Target | Coverage |
> |---|---|---|---|
> | Marla | 1,200 | 1,500 | 80% |
> | marla | 90 | | |
> | Unknown | 45 | | |

What's wrong: the second sync number counts to the end of the day. One district is two rows, so both are wrong. "Unknown" isn't explained.

> **After.** **By 17:00, 540 of 800 phones had synced (68%). By midnight it was 604 (76%).** The other 196 may still hold visits, so today's results could rise.
>
> | District | Treatments | Target | Target achievement |
> |---|---|---|---|
> | Marla | 1,290 | 1,500 | 86%, Moderate |
> | No district recorded | 45 | No target | |
>
> *"Marla" and "marla" were the same place and are now one row. 45 treatments have no district. They are in the total, but not in any district.*

## Our own files, against this

I read three files our tool made on 22 December, from the export owner's sample "SMC cumulative report".

| File | What it did | Checks missed |
|---|---|---|
| Message text | Its points include "34 entries." and "Most visits: Refused, 3,166." It says treatments "peaked on 29 Jun", before the campaign began on 2 July: that's the start of the week | 1, 3, 8 |
| PDF | 13 pages. A contents list comes before any finding. The conclusion is an empty prompt on page 12 | 1, 7, 8, 10 |
| Phone picture | A full-width orange bar reads "3 MODERATE". Navy and orange, where the app is green and blue | 1, 7, 8 |

The numbers are well sourced: every measure has its formula. The writing isn't there yet.
