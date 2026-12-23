# Demo script: Supervisor Next Best Action

Plan row: **W3-01** ([plan.md](plan.md) §4). Journey: [SUBMISSION.md](../../SUBMISSION.md).

Status: **Draft, updated 2026-12-23. Not yet agreed by the team.** Written against the branch as it is on 23 December: the service is deployed and reads the shared database (Postgres, read-only); run locally with no settings it shows made-up sample figures.

**Proposed, to agree:** the walk-through runs on **sample data**, because only there do all nine rules and the scripted clicks appear. It ends with a 20-second **proof on real data** at the deployed address, where Day 2 raises three risks (rules version 4).

**What this script is.**
- One spoken walk-through of **4 minutes**, for the live demo on 24 December. The same words and clicks are the shot list for the video (W3-03).
- A check list for the hour before, and what to do when something breaks.
- The sheet for the run-through by a person outside the team (W3-05).

**Lines marked `[changes]`** depend on work that is not finished. §6 says which plan row changes each one.

## 1. The one sentence

> At six in the evening a supervisor has five or six teams and twenty minutes. We turn the day's data into a short list of risks, each with its evidence and a next action, and turn the supervisor's decisions into a checked plan for tomorrow.

Say it first and last. Everything else in the demo is evidence for it.

## 2. Before you start

| Check | How |
|---|---|
| The sample service is up (walk-through) | `cd six-pm-sharp && python3 -m service`, then `http://localhost:8080/health` answers `"status": "ok"` and `"data_source": "sample"` |
| The deployed service is up (proof) | spare1.hack.digit.org/health` answers `"status": "ok"` and `"data_source": "postgres"` |
| You know which data each tab is on | **Say what `/health` shows; never say "real data" on a tab that says `sample`** |
| A clean start | Decisions and plan versions are now stored and come back on reload, so a reload does not clear them. Start each day again before the demo: open `/?reset=1` on the local address and on the deployed address |
| Browser | One window, zoom 100%. Tab 1: local, Day 2. Tab 2: the deployed address, Close the day, Day 2. A third tab at phone width if you show step 9 |
| Tests | `python3 -m unittest discover -s tests` passes (134 tests on 23 December) |
| Fallback | A recording of this walk-through is open in another window (§5) |

One person speaks, one person clicks. The person who clicks does not speak.

## 3. The walk-through (4:00)

| Time | Click | Say |
|---|---|---|
| **0:00** | Nothing. The console shows "Today so far", Day 2 | The one sentence from §1. Then: "This is a supervisor's console for one campaign. Today is Day 2. Every figure in this walk-through is a sample value, so that you see all nine rules. At the end I show the same service on real aggregates from the shared database." |
| **0:25** | Point at the team table, the projection and "ways to finish" | "Before closing the day the supervisor sees where each team is, when the campaign finishes at this pace, and what it takes to finish on time. The assumptions behind the projection are written on the screen." |
| **0:45** | Click the **Team 5** row | "Inside a team, people are shown by code only, never by name. One person here has sent no data for three days. That is a risk of its own." |
| **1:00** | Click **Close the day**, then step 3 **Choose next actions** | "At six the daily run turns the day into a short list. Each item has the same six parts: what happened, where, the evidence, the risk if nothing is done, the suggested actions, and the version of the rule that raised it. Nine rules, in one file, with thresholds a programme can change. The list is ranked: the most severe, with the most at stake, comes first." |
| **1:30** | On the Team 6 card click **Notify team to sync** | "Team 6 had work planned and nothing has arrived. The supervisor picks an action. It moves to Decided, with a time to check back: seven o'clock. The supervisor decides; the system never acts on its own." |
| **1:50** | Click **No reply** on that row | "Nobody answers. The risk comes back on top, one step up: now it suggests calling the team lead. `[changes]` Here I press the button to show it; the next run does this by itself." |
| **2:10** | Click step 4 **Plan for tomorrow** | "Decisions become tomorrow's plan. Work not done today is carried forward, team by team, and the totals add up to the suggested plan." |
| **2:25** | In **Move work between teams** type `500`, click **Move** | "Supervisors are tired at six. I meant 50 and typed 500. Team 1 shows 'Not possible', Team 4 is flagged as an unusual change, and Confirm is blocked." |
| **2:45** | Click **Remove the moves into Team 1**, then **Validate plan**, then **Apply** on the "Better" line | "The plan check names the problem and offers the fix. Then it goes one step further: Team 4 is still over what a team can do in a day, so it proposes a better split." |
| **3:10** | Click **Confirm plan and notify teams** | "Confirmed, as Version 2. Every run, recommendation, decision and plan version is kept, so anyone can ask later what was known and who decided." |
| **3:25** | Click **Day summary**, then **Campaign summary** | "The day ends with what went well, what went badly and what was done about it. The same record builds the end-of-campaign view." |
| **3:40** | Scroll to **Mobile app** | "And this is what a team lead receives. These twelve phone screens are pictures of the design, not a working app." |
| **3:50** | Switch to tab 2: the deployed address, **Close the day**, Day 2 | "The same service, deployed, reading the shared database read-only: one ward of a campaign in Punjab, six teams, aggregates only. On this day it raises three risks, ranked: at this pace the campaign will not finish on time, Team 4 is below its plan, and Team 3 is far under its day. `[changes]` Two of the nine rules, missed children and another team in the area, are not read on real data yet. The same screen is also a page inside the HCM Console. Nine rules, stored decisions, a checked plan, 134 tests." Then the one sentence from §1. |

**If you have 3 minutes,** drop 0:25 and 3:25. **If you have 5,** add Day 1 after 0:45: click **Day 1**, show the "view only" note and the starting plan, and say that earlier days can be read but not changed. **Or, for the rules (about 40 seconds, sample tab):** click **Settings**. Say: "Each campaign type gets a prepared set of rules, all on. A supervisor switches off what does not apply or changes a threshold, and can reset it." Choose **16:00**, click **Run the hourly check**: "Some rules are also checked every hour. Refusals in Village 7 passed ten percent at four o'clock, so the supervisor got one alert with the suggested action. It is not repeated." Run `/?reset=1` first, so no alert is already there.

## 4. What we say, and what we do not

| We say | We do not say |
|---|---|
| "Sample figures" on the local tab. "Real aggregates, read-only" only on the deployed tab, while its `/health` shows `postgres` | "Live", "production"; "real data" on a tab that shows `sample` |
| "The supervisor decides" | That the system assigns, penalises or pays anyone |
| "Nothing is sent" for notifications | That teams receive messages |
| "Pictures of the design" for the phone screens | "The mobile app" |
| "Assumed thresholds: 5% buffer, about 460 a team a day, 30% for an unusual change" | That the thresholds are agreed or validated |
| "People are shown by code" | Any name, phone number or household location |

**Questions we expect.**

| Question | Answer |
|---|---|
| Is this on real campaign data? | The deployed service is: it reads aggregates from the shared database, read-only, for one ward and four days of one campaign. Team totals for Day 2 were checked by hand against a separate query. The walk-through itself is on sample figures. All four views draw the service's figures there. Not read on real data: missed children and another team in the area `[changes]` |
| Is this machine learning? | No. Nine written rules with stated thresholds, so every recommendation can be explained and repeated. |
| What happens if a device never syncs? | We warn and do not block. The plan is labelled as based on incomplete data, and a late sync updates it on the next run. |
| Does it change anything in HCM? | No. It reads aggregates and writes only to its own store. Targets, instructions and notifications stay there. |
| Is it part of HCM? | The screen is a page of the HCM Console's dashboard module in our build of the console, and reuses the console login. The home card is in our build only. |
| Who decided? | Each decision stores the HCM user who made it. Sign-in on the service's own address was tested against a stand-in for HCM only. |
| Would it work for another campaign? | The campaign, its days, the team mapping and the thresholds are configuration. The rules file prepares a set for each campaign type; the sets for bed nets and spraying are assumed and not run on such a campaign. `[changes]` |
| Can a programme change the rules? | Yes, per campaign: switch a rule off or change a threshold on the rules page, and reset it. The change is stored with who made it and applies from the next run. Adding a new rule still needs code. |
| Does the supervisor have to wait until six? | Three rules are also checked every hour and raise one alert when the threshold is reached. Shown on sample data; the real demo day raises none. Alerts are stored and shown on the rules page; nothing is sent to a phone. `[changes]` |
| Why no map? | The shared data has no boundary shapes, and household location is restricted. |

## 5. When something breaks

| What happens | What to do |
|---|---|
| The page does not load | Check `/health`. If it does not answer, restart the service; the reload takes a few seconds. Keep talking through §1 |
| A click does nothing or shows the wrong state | Reload the page and start again from the last row of §3 you finished. Say "let me reload" and nothing more |
| The deployed address is down | Skip the proof at 3:50. Say that the real-data run is deployed but not reachable now; do not describe figures you cannot show |
| Nothing works | Play the recording (W3-03) and speak over it |
| A figure differs from what you rehearsed | Read what is on the screen. Do not explain the difference live |

Do not fix anything in front of the audience.

## 6. Lines that change as the build moves

| Line | Changes when | To |
|---|---|---|
| Sample walk-through, real proof | The team decides otherwise | If the whole demo moves to real data, §3 must be rewritten: Team 5, Team 6 and the 500 move are sample cases |
| 1:30 and 3:10 decisions and plan "are kept" | **Done 23 December (W1-10).** A click on the screen is stored, on sample and on real data, and restored on reload | No change to the words |
| 1:50 "here I press the button" | W2-01 is built in the service. Not yet rehearsed on the screen | If a second run on the screen reopens the risk in rehearsal: "The next run reopened it by itself", and start a run instead of pressing No reply |
| 3:25 summaries | W2-02 and W2-03 are built in the service. On real data both summaries are drawn from the API | No change to the words |
| 3:50 "three risks" and "two of the nine rules are not read" | A rules change, or missed children or another team's area is read on real data | Read the risks that are on the screen |
| Rules page and hourly alert | The deployed service is redeployed with it; an alert shows on the main screen | Show it on the deployed tab; drop "on the rules page" |
| 3:50 figures | Any change to the read layer or the rules | Read what the screen shows. Recount the tests |
| 0:25 and 0:45 "Today so far" | **Done 23 December (W1-11).** On real data it reads the service, as of 14:00 | No change: the walk-through shows it on the sample tab |

Check this table again on the morning of 24 December, against plan.md §3.1.

## 7. Video (W3-03)

- Length **3:50 to 4:10**, inside the 3 to 5 minutes asked for.
- Record the screen at 1920×1080 with the browser at 100%. Record the voice separately and lay it over, so a slip in one does not cost the other.
- Use §3 unchanged: the Time column is the cut list, the Say column is the narration.
- First frame: team name, use case and the one sentence. Last frame: the branch `six-pm-sharp` and the three team names.
- Put the words **"sample figures"** on screen as a caption up to 3:50, and **"real aggregates, read-only"** from 3:50.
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
