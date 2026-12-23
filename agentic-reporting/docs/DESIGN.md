# How a screen and a report should look and read

For anyone who builds or changes a screen, a report, a file or a message. What a number means is in `docs/data/DEFINITIONS.md`. No real officer has tested any of this yet: it rests on the use case, reviews by simulated users and our own judgement. All figures in the examples are made up.

## Check your work

`node ui/shared/check-contrast.mjs` checks the colours, and `ui/app/test/checks.mjs` tests more of these rules on the running app. The rest a person checks.

### The usability gate: 12 checks before a screen is done

Every answer must be yes.

1. **Can people choose what the job needs?** One, several, all, a range, a comparison. Try real requests, such as "3 to 5 July", "these two wards", "below 80%".
2. **Does each list hold only real choices, in the reader's words?** Open it as `national`, the longest list.
3. **Does every choice reach everything that leaves the screen?** Page, file, email, reader's page, schedule, template: compare the first number in each.
4. **Does every number say its place and dates, or "whole campaign"?** Cover the controls with your hand and try.
5. **Is a choice kept, and easy to undo?** Undo, the browser's Back, reload.
6. **Is nothing saved, sent or changed until the person presses a button that says so?**
7. **Do people know exactly who gets what, when, and until when?** Say it aloud from the screen before pressing Send.
8. **Do empty, slow and failed states say what happened and what to do next?** Try dates without records, and block the file service.
9. **Can each role finish everything it is offered?** As `partner` and `supervisor`, no button may end in "you can't".
10. **Is the same thing called the same everywhere?** Compare screen, PDF, Excel and email with the words below.
11. **Does it work with a keyboard, and with nothing but the words?** Focus shows, stays in dialogs, and returns after Escape.
12. **Does it work on a phone (360 px) and at 200% zoom?**

## Who it is for

| Person | Role | Where | Comes for | Gives up if |
|---|---|---|---|---|
| District data officer | `district` | Laptop, often a phone, every evening | A report for the district; answers to questions from above | It asks which table to use |
| Programme manager | `state`, `national` | Between meetings, from a message | On track? Where not? Who acts? | The answer is below three charts |
| Supervisor | `supervisor` | Phone, sunlight, weak signal | Where do my teams go tomorrow? | It is slow, small or about other areas |
| Partner | `partner` | Laptop, weekly or later | A figure to quote and what it means | Two reports disagree with no reason |
| Analyst | `analyst` | Laptop, all day | Fewer one-off requests; checking others' logic | The query is hidden |

When two needs clash, the reader on the phone wins over the maker on the laptop: a report is made once and read many times.

The full journey is discover, understand, borrow a report, build, check, save as template, send, receive, act, come back. **The shortest good path is open, pick a report, send;** building and templates must never block it. Each step has one duty that is easy to forget:

- **Start:** campaign, area and freshness are visible, and what does not exist yet is named.
- **Borrow and build:** a copy opens with the person's own area in it, never an empty builder. Choices that can't work are greyed with a reason and a way on, not hidden. While figures load, never show old ones under new dates as if they were current.
- **Check:** "How is this counted?" beside every number: a sentence, the formula, the record count, then the SQL. Before the first send a person confirms they have checked; never tick it for them.
- **Send:** show the message as it will arrive. Tick nobody in advance. A link shows each person only what they may see, and a file is built with the recipient's limits. A schedule has an end.
- **Act:** a place, a thing to check and a role. Offer it as something to consider.
- **Come back:** if a sent figure has changed, say "90% now, 88% when sent", and why if known.

## What makes a good report

1. **Answer first.** The first sentence says who, how much, of which target: "On Day 1, teams gave 32,800 treatments: 82% of the day's target of 40,000 (Moderate)." The headline is a finding, not a title.
2. **Every percentage names its target,** and every status names its percentage.
3. **One message per chart,** written as its heading: "Most of the fall came in cycle 3". No finding? Use a table, or cut it. No chart with one bar.
4. **Every number has a source:** what, out of how many, which place, which dates. If one part ignores the chosen dates, mark that part "Whole campaign".
5. **The same number is the same everywhere:** screen, message, PDF, Superset. If two differ, say what each counts.
6. **Causes only if recorded.** "Medicine ran out for 4 days", then "reached 39%". Records show where children were missed, not why.
7. **Say what to do next:** place, check, role. "Strengthen supervision" doesn't count.
8. **Say what is missing,** next to the number it affects: phones not synced, no target, few records.
9. **Say it once.** One status word for a group of rows; tag only the rows that differ.

| Reader | Length | Leave out |
|---|---|---|
| Supervisor | One phone screen, then detail; about 200 words | Other areas, method, history |
| District officer | 1 to 2 pages | State comparisons, unless asked |
| State or national manager | 1 page, details behind | Facility tables |
| Partner | 2 to 4 pages | Data quality, sync, anything about staff |
| Analyst | An Excel file or a dashboard | Long text |

A PDF has the answer, target and three places to look on page 1, a contents list only over 6 pages, repeated table headings, and the counting rules last. On a phone a table shows the place and one number.

### The score: ten checks, 0 to 2 points each

The report writer applies them by rules (`platform/writer/writer/rubric.py`), because a language model must not judge arithmetic. It shows the score and what it could not check, and it never sends.

1. Answer first · 2. Target named · 3. Words match numbers ("passed", "fell", "most" are true) · 4. Status right · 5. One number, one value · 6. Traceable to a query · 7. One message per chart · 8. What to do next · 9. Gaps are shown · 10. Right length

**16 or more:** a person may send it. **11 to 15:** fix it first. **10 or less:** start again. **Stop, whatever the score,** if a word contradicts its number, one figure has two values without a reason, a number isn't in the data, a personal detail or something hidden from partners shows, or a cause nobody recorded is stated as fact.

## Words

Plain, short sentences. Sentence case for headings, Title Case only where DIGIT's own buttons have it. Every new text also in French. Names of measures come from the catalogue.

| Say | For | Don't say |
|---|---|---|
| report, part | What people read, and one piece of it | board, spec, section, widget |
| dashboard | The thing in Superset only | for our own pages |
| ready-made report, template, draft | One to start from, a recipe to reuse, not finished | catalogue item, preset, WIP |
| internal version, partner version | Who it is for | internal copy, audience |
| send, repeat | Giving someone a report, once or regularly | share, push, distribute |
| make a report; copy to Superset | From a dashboard; to one | import, sync, export bundle |
| kept, changed, left out | What moved between tools | lossy, unsupported |
| Target achievement; "reached 90% of its target" | Treated ÷ target, as a label and in a sentence | coverage, on its own |
| treatments | One per child per cycle, added up over cycles | children treated |
| still to treat | Target − treated | gap, shortfall |
| Low, Moderate, High | Result against target | red, poor, capitals |
| No target, Low activity, Not reported | No fair percentage | 0%, N/A, null |
| worth checking | Something our checks found | anomaly, outlier, flagged |
| Data up to 31 August 2026 | How fresh | 1 Sep 00:00 UTC |
| made-up data; test only | Not real; does not really send | synthetic, simulated |
| down 5.7 points | A change between two percentages | -5.7% |
| state, district, ward, health facility | Levels, named per country | LGA in one place, district in another |

Never say table names, raw codes, "entity", "dimension", "query", "error", "invalid", "oops" or "sorry". Explain a code where it appears: "Nobody home (`CLOSED_HOUSEHOLD`)".

### When things go wrong

Say what happened, then give a way on. `ui/app/src/lib.ts` turns each refusal of the data service into these words; keep the technical text under "Details for analysts".

| When | Words |
|---|---|
| Nothing matches | **Nothing recorded for these choices.** No {thing} in {area} between {from} and {to}. Offer all dates, a wider area |
| Nothing has arrived | **Not reported.** Nothing has arrived from {area} since {time}. This does not mean zero |
| Under 10 records | **Low activity.** Only {n} records, so a percentage could mislead |
| Under 30 in an outlier check | **Too few to judge.** We need at least 30 to say whether an area is unusual |
| No target | **No target set for {area}.** We can show what was done, but not the share of a target |
| Records without an area | **{n} records have no area.** They are in the total but not in any area |
| Old data | **This may be out of date.** The newest record is from {time}. Phones that have not sent their data are not counted |
| No link (`NO_JOIN_PATH`, `NEEDS_JOIN`) | **These two cannot be combined.** {A} and {B} are recorded separately, with nothing that links them |
| Would count twice (`FANOUT_REFUSED`) | **This would count some {thing} more than once.** One {A} can have many {B}. Suggest a measure that works |
| Not defined (`UNKNOWN_…`) | **We do not measure "{words}" yet.** The closest we have: {nearest}. For "coverage": "Coverage of what?" |
| No dates (`NO_TIME`) | **{Thing} have no dates, so we cannot show a trend.** Show the total |
| Too heavy (`TOO_HEAVY`) | **That is too much to show at once.** Use weeks instead of days, or pick fewer areas |
| Other area (`OUT_OF_SCOPE`) | **You can see your own area.** This one is outside it |
| Hidden (`NOT_PERMITTED`, `ACCESS_HIDDEN`) | **This detail is not open to your role.** You can still see totals |
| One person asked for | **Reports show counts, not people.** We never show names or phone numbers |
| Not sent | **Not sent to {channel}.** The report is saved. Try again, or copy the link |
| Service down | **We cannot reach the data right now.** Your report is safe. Try again |

## Layout

One rule decides most cases: **things that belong together sit closer than things that don't.** The frame is in `ui/app/src/frame/frame.css` and `layout.css`, the scale in `ui/shared/tokens.css`: `--space-1` to `--space-8` are 4, 8, 12, 16, 24, 32, 48 and 64 px.

- **Page:** content at most 1280 px wide (`--page`), centred. One left edge (`--edge`) for logo, title and first card. Gutter, card padding and gap between cards are 24 px, 16 on a phone. Running text at most 48rem.
- **Bars:** the same header everywhere, 64 px high (80 on a phone), with a bottom bar on a phone, also on the reading page.
- **First screen** at 1366 × 768 and on a phone: what happened, where, what next. From 960 px the answer takes two thirds and the next step one third. No first card with an empty half.
- **One solid button per view.** Everything else is outlined or a link. Buttons and fields are 40 px high, 44 on a phone.
- **Gaps:** 4 label to field · 8 lines about one thing · 12 heading to content, row padding · 16 parts of a card · 24 cards · 32 above a new section · 48 end of the page.
- **Type:** 40 page title (32 on a phone) · 32 a title that is a sentence (24) · 24 and 20 headings · 16 text · 14 small lines · 13 tags. Nothing smaller.
- **Tables:** words left, numbers right with aligned digits. A wide table scrolls in its own box, never the page.
- **Lists:** cards for campaigns, rows for places and findings. A card ends where its content ends; never stretch it.
- **Dates under a report's title,** on screen and in files. Place and dates in Ask are underlined parts of the sentence.
- Exceptions: nudges up to 3 px, the A4 page, drawings, and tags.

## DIGIT's look

The app uses `data-theme="digit"`: load `/shared/tokens.css`, then `/shared/digit.css` (the `dg-` classes), then your own file. Never write a colour code. `ui/shared/README.md` lists the names.

We follow the HCM console where it and design.digit.org differ, because people use the console every day. Measured on DIGIT's Storybook, `digit-ui-components-css` 2.0.0-dev-18, `digit-ui-health-css` 1.0.76 and pictures in the console's public manual, on 22 December 2026; we never signed in to a live console.

- **Measured:** page `#EEEEEE`, headings `#0B4B66`, text `#363636`, main button `#C84C0E`; top bar 72 px, card padding 24 px, button and field 40 px, table cells 16 px; corners 12 card, 8 button, 6 field, 4 table; Roboto, with Roboto Condensed for page titles. DIGIT publishes no page width that we found.
- **DIGIT pairs too pale for small text** (we need 4.5 to 1): `#C84C0E` on `#EEEEEE` is 4.03, so links are `#B0420B`; `#787878` on white is 4.42, so grey text is `#6B6B6B`; `#EA8D00` on white is 2.53, so warnings are `#9E5F00`. White on `#C84C0E` passes at 4.67.
- **Orange means "press this",** so it stays out of charts, text and statuses. Low is crimson `#8F1238`, Moderate yellow `#AD8A00`, High blue `#12639F`, each with its own shape and word, because red, brown and orange look alike to colour-blind readers.
- **Where we differ on purpose:** the menu shows words, not only icons; labels sit above fields; one solid button instead of one per card; no warning colours for plain facts; nothing under 13 px; no step-by-step form to edit a report.
- Roboto lacks ɓ, ɗ, ƙ and ƴ, so Fira Sans fills in for Hausa. We show no DIGIT, eGov or ministry logo.
- **Superset 6.1:** the files are in `ui/shared/superset/`. Put `digit_config.py` and `digit-theme.json` beside `superset_config.py`, add `from digit_config import *`, mount `ui/shared` at `/app/superset/static/assets/digit` and `head_custom_extra.html` in `/app/superset/templates/`, then restart. `digit-dashboard.css` goes into each dashboard's CSS box; check it after an upgrade.

## Decisions and why

- **The finished report page is the anchor.** Most people receive a report and never make one. A message, a completed campaign, a dashboard and Ask all lead to it. An editor is the wrong page to land on.
- **One product with several ways in.** Three early designs (a map of the data, a report editor, a question to finish) made readers choose between tools they didn't know. Their best parts are the Data page, the editor and Ask.
- **Ask is a sentence to finish,** because you then can't ask what the data can't answer. AI chat sits beside it and is never the only way in.
- **The Data page opens as a list.** The drawn map stays one press away and is not a way in: its coasts and borders look like real geography and mean nothing.
- **No ranking of people, no blame, no advice about one child or one worker.** People send and people decide.
- **No rebuild of Superset.** Superset is for exploring, a report is for telling. "Make a report" from a dashboard comes first (it isn't in this copy yet), because more people need to send than to explore.
- **From a dashboard:** the draft opens laid out, never empty. Filters become words. What is left out is listed first, in terms of what the reader loses, and leaves a labelled gap that a person removes. A number we can't match to our measures says so and gets no status. A later change in Superset never changes the report.
- **To Superset:** say before copying what stays live, what becomes a fixed picture and what is left out. If Superset can't enforce a limit, that part isn't copied.
- **Next best action:** rules first, prediction only if it beats "whoever was low will be low again", and only on real past campaigns. At most three suggestions, each with figures, from a fixed list of actions. Nothing acts without a person's click, and what was suggested and done is recorded, because without that nothing can be learned.

## Still worth doing

- **Test with real people.** Three colleagues, 15 minutes each, on their own phone: "What happened, and where would you go first?" If two of three can't name the place within 60 seconds of the message, the anchor is wrong.
- **A limit by number in a report,** such as "only below 80%" or "worst 10 with at least 30 visits". Limits pick from values today; only schedules know "below".
- **Which values stand behind `$1`, `$2`** in the shown SQL, so an analyst can run it.
- **PowerPoint on the reading page.** Its download menu has PDF, Word and Excel; PowerPoint is in the editor.
- **One set of words.** The catalogue still says "Still to reach" and "Areas that need a look"; the app says "still to treat" and "worth checking".
- **"Combine with something else"** on the Data page: the button exists in the code but isn't connected.
- **A campaign's own measures.** People finish a sentence (count, share, one measure ÷ another, average) instead of a formula, and two others approve it: an analyst the counting, a manager the meaning. Until then it is labelled a draft and stays out of partner and scheduled reports. Today the share service (`/metrics`) stores and approves proposals but calculates nothing.
- **French** needs a review by a French-speaking campaign officer.
- **Seen on 22 December, not tested again since:** partners offered "Replay" and "Look inside", which they can't use; the first click after dragging a part does nothing; half-empty last pages in two PDFs. First figures should show within 5 seconds at 400 kbit/s.
