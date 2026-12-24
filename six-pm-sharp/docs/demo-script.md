# Demo script: Supervisor Next Best Action

Plan row: **W3-01** ([plan.md](plan.md) §4). Journey: [SUBMISSION.md](../../SUBMISSION.md).

Status: **Updated 2026-12-24 to the current screen names.** Written against the branch as it is on 24 December: the service is deployed and reads the shared database (Postgres, read-only); run locally with no settings it shows made-up sample figures. The clicks in §3 are the `journey` of `SUBMISSION.md` and were run in a browser on 24 December at desktop and phone width.

**Proposed, to agree:** the walk-through runs on **sample data**, because only there do all nine rules and the scripted clicks appear. It ends with a 20-second **proof on real data** at the deployed address. Read the risks that are on the screen; do not quote a count from memory.

**What this script is.**
- One spoken walk-through of **4 minutes**, for a live demo on 24 December when the video cannot play. The video itself tells a different story on the practice campaign (§7).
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
| Browser | One window, zoom 100%. Tab 1: local, Day 2. Tab 2: the deployed address, End of day, on the day the left menu marks "Today". A third tab at phone width (360 wide) if you show the "Days and pages" button |
| Tests | `python3 -m unittest discover -s tests` passes (221 tests on 24 December) |
| Fallback | A recording of this walk-through is open in another window (§5) |

One person speaks, one person clicks. The person who clicks does not speak.

## 3. The walk-through (4:00)

| Time | Click | Say |
|---|---|---|
| **0:00** | Nothing. The screen shows "During the day", Day 2 of 5 | The one sentence from §1. Then: "This is a supervisor's screen for one campaign. Today is Day 2. Every figure in this walk-through is a sample value, so that you see all nine rules. At the end I show the same service on real aggregates from the shared database." |
| **0:25** | Point at the left menu, then at the team table | "The left menu is the campaign: Day 0 for preparation, each day, and the moments of today. During the day the supervisor sees where each team is. Team 6 has sent nothing: that is shown as unknown, not as zero." |
| **0:45** | Click the **Team 5** row | "Inside a team, people are shown by code only, never by name. One person here has sent no data for three days. That is a risk of its own." |
| **1:00** | In the left menu click **End of day** | "In the evening the daily run turns the day into a short list. The first line is the verdict. Below it, nine risks, ranked: the most severe, with the most at stake, comes first. Nine rules, in one file, with thresholds a programme can change." |
| **1:25** | On the Team 6 card click **Why this is here**, then **Notify team to sync** | "Each card shows the figures that raised it. Team 6 had work planned and nothing has arrived. The supervisor picks an action. It moves to Decided, with a time to check back. The supervisor decides; the system never acts on its own." |
| **1:50** | Click **No reply** on that row, then **I will call the team lead** | "Nobody answers. The risk comes back on top, one step up: now it suggests calling the team lead. Here I press the button to show it. When the day is run again the service does this by itself. There is no timer." |
| **2:10** | On the Village 12 card click **Revisit tomorrow · Team 4** | "Decisions become tomorrow's plan at once. Team 4's target goes up by ninety-six, and its first instruction is the revisit." |
| **2:25** | Click the step **Change the plan**. In **Move work between teams** type `500`, click **Move** | "Supervisors are tired at six. I meant 50 and typed 500. Team 1 shows 'Not possible', Team 4 is flagged as an unusual change, and the confirm button is blocked." |
| **2:45** | Click **Remove the moves into Team 1**, then **Validate plan**, then **Apply** on the "Better" line | "The plan check names the problem and offers the fix. Then it goes one step further: Team 4 is still over what a team can do in a day, so it proposes a better split." |
| **3:05** | Click **Confirm plan and notify teams** | "Confirmed, as a version. A notice is written for each team and kept in our service. It is not sent to a phone: the button's wording is older than that." |
| **3:15** | In the left menu click **Team plans for Day 3** | "One card for each team: its target and what to do first. Tomorrow morning the supervisor briefs the teams from this page." |
| **3:30** | Click **Day 2**, then **Day summary**, then **Campaign summary** | "The day ends with what went well, what went badly and what was done about it. On sample data the campaign summary is an invented result, and it says so." |
| **3:45** | Switch to tab 2: the deployed address, **End of day** | "The same service, deployed, reading the shared database read-only: one ward of one campaign, six teams, counts only. Today comes from the campaign's dates. This campaign is over, so for a demonstration the day is moved by hand with the box in the left menu. Two of the nine rules, missed children and another team in the area, are not read on real data yet. The same screen is also a page inside the HCM Console." Read the risks on the screen. Then the one sentence from §1. |

**If you have 3 minutes,** drop 0:25 and 3:30. **If you have 5,** add one of these.

- **Day 1 and Day 0:** click **Day 1**, show the "view only" note, and say that earlier days can be read but not changed. Click **Day 0 Preparation** and show the open points before the campaign starts.
- **The rules (about 40 seconds, sample tab):** click **Rules for this campaign**. Say: "Each campaign type gets a prepared set of rules, all on. A supervisor switches off what does not apply or changes a threshold, and can reset it." Choose **16:00**, click **Run the hourly check**: "Three rules are also checked every hour. At four o'clock three of them reached their threshold, so the supervisor got one alert each, with the suggested action. It is not repeated." Run `/?reset=1` first, so no alert is already there.
- **The phone design:** open `/?prototype` and scroll to **Mobile app**. Say: "These twelve phone screens are pictures of the design, not a working app."

## 4. What we say, and what we do not

| We say | We do not say |
|---|---|
| "Sample figures" on the local tab. "Real aggregates, read-only" only on the deployed tab, while its `/health` shows `postgres` | "Live", "production"; "real data" on a tab that shows `sample` |
| "The supervisor decides" | That the system assigns, penalises or pays anyone |
| "A notice is written", "Confirmed". "Nothing is sent to a phone" | "Sent", "notified", or that teams receive messages |
| "Pictures of the design" for the phone screens | "The mobile app" |
| "Assumed thresholds: 5% buffer, about 460 a team a day, 30% for an unusual change" | That the thresholds are agreed or validated |
| "People are shown by code" | Any name, phone number or household location |

**Questions we expect.**

| Question | Answer |
|---|---|
| Is this on real campaign data? | The deployed service is: it reads aggregates from the shared database, read-only, for one ward and four days of one campaign. Team totals for Day 2 were checked by hand against a separate query. The walk-through itself is on sample figures. The views (During the day, End of day, Day summary, Campaign summary) draw the service's figures there. Not read on real data: missed children and another team in the area `[changes]` |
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
| Sample walk-through, real proof | The team decides otherwise | If the whole demo moves to real data, §3 must be rewritten: Team 5, Team 6, Village 12 and the 500 move are sample cases |
| 1:50 "here I press the button" | The follow-up by the next run is built in the service. On the sample screen the button is still pressed by hand | If a second run on the screen reopens the risk in rehearsal: "The next run reopened it by itself", and start a run instead of pressing No reply |
| 3:05 "the button's wording is older" | The confirm button on the sample screen stops saying "teams notified" | Drop the sentence |
| 3:45 which day is "Today" on the deployed tab | The demonstration box is used, or `TODAY` is changed | Read the day the left menu marks "Today" |
| 3:45 "two of the nine rules are not read" | Missed children or another team's area is read on real data | Read the risks that are on the screen |
| Any figure | Any change to the read layer or the rules | Read what the screen shows. Recount the tests |

## 7. Video (W3-03)

The video is made. It is 4 minutes 58 seconds, inside the 3 to 5 minutes asked for.

- It is **not** a recording of §3. It tells one supervisor's evening on the **practice campaign** (simulated data in our own service): the verdict, three ranked risks, accept, disagree, notify, her own instruction, confirm, the team cards next morning, late data, moved work, every team behind, an extension and the last day.
- It uses the same screen names as §3 and `SUBMISSION.md`: "End of day", "Team plans", "Confirmed", "Notice written".
- It says plainly that the notice stays in our service and does not reach a team's phone, and it shows the phone screens as a design that is not built.
- It says "nine rules" and shows no real field data. The story package quotes 205 tests, the count when it was made.
- To check before submitting: any frame or slide that names the team lists the two members only.
- If a screen changes after the recording, record again. A video that shows an older screen than the deck breaks "deck, video and `SUBMISSION.md` tell the same story".

## 8. Run-through by a person outside the team (W3-05)

Proves S7: a person outside the team completes the journey unaided, at desktop and at phone width.

**Who:** someone who has not seen the mock or heard this script. **Give them:** the address and the `journey` block of `SUBMISSION.md`, nothing else. **Do not help.** If they are stuck for a minute, note where and move them on.

| Step of the journey | Done unaided | Stuck for (seconds) | What they said or tried |
|---|---|---|---|
| 1 Open the screen | | | |
| 2 Team 5 row | | | |
| 3 End of day | | | |
| 4 Why this is here, Notify team to sync | | | |
| 5 No reply, call the team lead | | | |
| 6 Revisit tomorrow | | | |
| 7 Change the plan, move 500 | | | |
| 8 Remove the moves, Validate, Apply | | | |
| 9 Confirm | | | |
| 10 Team plans | | | |
| 11 Day summary | | | |
| 12 Day 1 | | | |
| 13 Campaign summary | | | |
| 14 Day 0 Preparation | | | |
| 15 Rules, hourly check | | | |
| 16 Mobile app pictures | | | |

Run it once at desktop width and once at phone width (360 px). On the phone the left menu opens with the "Days and pages" button. **Not done yet:** on 24 December the journey was run by a script at both widths, not by a person outside the team. Afterwards ask three questions and write the answers down word for word:

1. What is this for?
2. What would you do next if you were the supervisor?
3. What did you not believe?

**It passes when** all sixteen steps are done unaided at both widths. A step that fails is a fix to the journey's wording or to the screen, raised with the team; the run-through is then repeated with a different person.
