# Demo script: Supervisor Next Best Action

Plan row: **W3-01** ([plan.md](plan.md) §4). Journey: [SUBMISSION.md](../../SUBMISSION.md).

Status: **Draft, 2026-12-22. Not yet agreed by the team.** Written against the service as it is on 22 December: the screen is the frozen mock, and every figure is a made-up sample value.

**What this script is.**
- One spoken walk-through of **4 minutes**, for the live demo on 24 December. The same words and clicks are the shot list for the video (W3-03).
- A check list for the hour before, and what to do when something breaks.
- The sheet for the run-through by a person outside the team (W3-05).

**Lines marked `[changes]`** depend on work that is not built yet. §6 says which plan row changes each one.

## 1. The one sentence

> At six in the evening a supervisor has five or six teams and twenty minutes. We turn the day's data into a short list of risks, each with its evidence and a next action, and turn the supervisor's decisions into a checked plan for tomorrow.

Say it first and last. Everything else in the demo is evidence for it.

## 2. Before you start

| Check | How |
|---|---|
| The service is up | `cd six-pm-sharp && python3 -m service`, then `http://localhost:8080/health` answers `"status": "ok"` |
| You know which data it is on | The same answer shows `"data_source"`. Today it is `sample`. **Say what it shows; never say "real data" while it says `sample`** |
| A clean start | Restart the service and reload the page, so no earlier decision or plan version is on screen |
| Browser | One window, one tab, zoom 100%, Day 2 showing. A second tab at phone width if you show step 9 |
| Tests | `python3 -m unittest discover -s tests` passes (69 tests on 22 December) |
| Fallback | A recording of this walk-through is open in another window (§5) |

One person speaks, one person clicks. The person who clicks does not speak.

## 3. The walk-through (4:00)

| Time | Click | Say |
|---|---|---|
| **0:00** | Nothing. The console shows "Today so far", Day 2 | The one sentence from §1. Then: "This is a supervisor's console for one campaign. Today is Day 2. `[changes]` Every figure you see is a sample value: the rules and the plan run in our service, and reading the shared database is the next change." |
| **0:25** | Point at the team table, the projection and "ways to finish" | "Before closing the day the supervisor sees where each team is, when the campaign finishes at this pace, and what it takes to finish on time. The assumptions behind the projection are written on the screen." |
| **0:45** | Click the **Team 5** row | "Inside a team, people are shown by code only, never by name. One person here has sent no data for three days. That is a risk of its own." |
| **1:00** | Click **Close the day**, then step 3 **Choose next actions** | "At six the daily run turns the day into a short list. Each item has the same six parts: what happened, where, the evidence, the risk if nothing is done, the suggested actions, and the version of the rule that raised it. Nine rules, in one file, with thresholds a programme can change." |
| **1:30** | On the Team 6 card click **Notify team to sync** | "Team 6 had work planned and nothing has arrived. The supervisor picks an action. It moves to Decided, with a time to check back: seven o'clock. The supervisor decides; the system never acts on its own." |
| **1:50** | Click **No reply** on that row | "Nobody answers. The risk comes back on top, one step up: now it suggests calling the team lead. `[changes]` Here I press the button to show it; the next run does this by itself." |
| **2:10** | Click step 4 **Plan for tomorrow** | "Decisions become tomorrow's plan. Work not done today is carried forward, team by team, and the totals add up to the suggested plan." |
| **2:25** | In **Move work between teams** type `500`, click **Move** | "Supervisors are tired at six. I meant 50 and typed 500. Team 1 shows 'Not possible', Team 4 is flagged as an unusual change, and Confirm is blocked." |
| **2:45** | Click **Remove the moves into Team 1**, then **Validate plan**, then **Apply** on the "Better" line | "The plan check names the problem and offers the fix. Then it goes one step further: Team 4 is still over what a team can do in a day, so it proposes a better split." |
| **3:10** | Click **Confirm plan and notify teams** | "Confirmed, as Version 2. Every run, recommendation, decision and plan version is kept, so anyone can ask later what was known and who decided." |
| **3:25** | Click **Day summary**, then **Campaign summary** | "The day ends with what went well, what went badly and what was done about it. The same record builds the end-of-campaign view." |
| **3:40** | Scroll to **Mobile app** | "And this is what a team lead receives. These twelve phone screens are pictures of the design, not a working app." |
| **3:50** | Stop on the phone screens | "What is real today: nine rules, the daily run, stored decisions, the plan and the plan check, behind an API with 69 tests. `[changes]` What is next: the shared database and the screen on that API." Then the one sentence from §1. |

**If you have 3 minutes,** drop 0:25 and 3:25. **If you have 5,** add Day 1 after 0:45: click **Day 1**, show the "view only" note and the starting plan, and say that earlier days can be read but not changed.

## 4. What we say, and what we do not

| We say | We do not say |
|---|---|
| "Sample figures", for as long as `/health` shows `sample` | "Real data", "live", "production" |
| "The supervisor decides" | That the system assigns, penalises or pays anyone |
| "Nothing is sent" for notifications | That teams receive messages |
| "Pictures of the design" for the phone screens | "The mobile app" |
| "Assumed thresholds: 5% buffer, about 460 a team a day, 30% for an unusual change" | That the thresholds are agreed or validated |
| "People are shown by code" | Any name, phone number or household location |

**Questions we expect.**

| Question | Answer |
|---|---|
| Is this on real campaign data? | Not yet. The rules run on recorded sample facts. Each rule is mapped to a table in the shared database that has rows (spec §3); the read layer is the next change. `[changes]` |
| Is this machine learning? | No. Nine written rules with stated thresholds, so every recommendation can be explained and repeated. |
| What happens if a device never syncs? | We warn and do not block. The plan is labelled as based on incomplete data, and a late sync updates it on the next run. |
| Does it change anything in HCM? | No. It reads aggregates and writes only to its own store. |
| Would it work for another campaign? | The campaign, its days, the team mapping and the thresholds are configuration. Not yet shown on a second campaign. `[changes]` |
| Why no map? | The shared data has no boundary shapes, and household location is restricted. |

## 5. When something breaks

| What happens | What to do |
|---|---|
| The page does not load | Check `/health`. If it does not answer, restart the service; the reload takes a few seconds. Keep talking through §1 |
| A click does nothing or shows the wrong state | Reload the page and start again from the last row of §3 you finished. Say "let me reload" and nothing more |
| The deployed address is down | Use the local service. Say that it is local |
| Nothing works | Play the recording (W3-03) and speak over it |
| A figure differs from what you rehearsed | Read what is on the screen. Do not explain the difference live |

Do not fix anything in front of the audience.

## 6. Lines that change as the build moves

| Line | Changes when | To |
|---|---|---|
| 0:00 "every figure is a sample value" | W1-02 and W1-04 are done and `/health` shows `clickhouse` | Name the campaign and days, and say "aggregates from the shared database, read-only" |
| 1:30 and 3:10 decisions and plan "are kept" | W1-10 is done. Until then a click on the screen is not stored; only the API stores | No change to the words. Until W1-10, do not reload the page to "prove" it |
| 1:50 "here I press the button" | W2-01 is done | "The next run reopened it by itself" and start a run instead of pressing No reply |
| 3:25 summaries | W2-02 and W2-03 are done | "Generated from today's recommendations and decisions". Until then say "shown from the mock" |
| 3:50 "what is real today" | Each Wave 1 or Wave 2 row that lands | Move the row from "next" to "real". Recount the tests |
| Address in §2 | W1-12 is done | The deployed address, with the local command as the fallback |

Check this table again on the morning of 24 December, against plan.md §3.1.

## 7. Video (W3-03)

- Length **3:50 to 4:10**, inside the 3 to 5 minutes asked for.
- Record the screen at 1920×1080 with the browser at 100%. Record the voice separately and lay it over, so a slip in one does not cost the other.
- Use §3 unchanged: the Time column is the cut list, the Say column is the narration.
- First frame: team name, use case and the one sentence. Last frame: the branch `six-pm-sharp` and the three team names.
- Put the words **"sample figures"** on screen as a caption for as long as that is true.
- Record after the last change to the screen, or record again. A video that shows an older screen than the deck breaks "deck, video and `SUBMISSION.md` tell the same story".

## 8. Run-through by a person outside the team (W3-05)

Proves S7: a person outside the team completes the journey unaided, at desktop and at phone width.

**Who:** someone who has not seen the mock or heard this script. **Give them:** the address and the `journey` block of `SUBMISSION.md`, nothing else. **Do not help.** If they are stuck for a minute, note where and move them on.

| Step of the journey | Done unaided | Stuck for (seconds) | What they said or tried |
|---|---|---|---|
| 1 Open the console | | | |
| 2 Team 5 row | | | |
| 3 Day 1 | | | |
| 4 Close the day, step 3 | | | |
| 5 Notify team to sync | | | |
| 6 No reply | | | |
| 7 Move 500 | | | |
| 8 Remove the moves | | | |
| 9 Validate and Apply | | | |
| 10 Confirm | | | |
| 11 Day summary | | | |
| 12 Campaign summary | | | |
| 13 Mobile app | | | |

Run it once at desktop width and once at phone width (about 400 px). Afterwards ask three questions and write the answers down word for word:

1. What is this for?
2. What would you do next if you were the supervisor?
3. What did you not believe?

**It passes when** all thirteen steps are done unaided at both widths. A step that fails is a fix to the journey's wording or to the screen, raised with the team; the run-through is then repeated with a different person.
