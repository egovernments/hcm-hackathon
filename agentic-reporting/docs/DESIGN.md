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

**The shortest good path is open, pick a report, send;** building and templates must never block it. While figures load, never show old ones under new dates. Tick no recipient in advance. If a sent figure has changed, say "90% now, 88% when sent".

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

The most is 20: 16 or more may be sent, 10 or less starts again. It stops, whatever the score, if a word contradicts its number, a figure has two values, a detail is personal or hidden from partners, or a cause nobody recorded is stated.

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

Say what happened, then give a way on. `ui/app/src/lib.ts` turns each refusal of the data service into words; the technical text stays under "Details for analysts". "No records" is "Not reported. This does not mean zero". Under 10 records: "a percentage could mislead". No target: "We can show what was done, but not the share of a target". Another area: "You can see your own area". A hidden detail: "not open to your role". Not sent: "The report is saved. Try again, or copy the link".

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

The app uses `data-theme="digit"` (`ui/shared/README.md`). Never write a colour code. We follow the HCM console where it and design.digit.org differ.

- **Orange means "press this",** so it stays out of charts, text and statuses. Low is crimson, Moderate yellow, High blue, each with its own shape and word, because red, brown and orange look alike to colour-blind readers.
- **DIGIT pairs too pale for small text** (we need 4.5 to 1): `#C84C0E` on grey, so links are `#B0420B`; `#787878`, so grey text is `#6B6B6B`; `#EA8D00`, so warnings are `#9E5F00`.
- **Where we differ on purpose:** the menu shows words, not only icons; labels sit above fields; one solid button on a screen; no warning colours for plain facts; nothing under 13 px; no step-by-step form to edit a report.
- Roboto lacks ɓ, ɗ, ƙ and ƴ, so Fira Sans fills in for Hausa. We show no DIGIT, eGov or ministry logo.
- **Superset 6.1:** `ui/shared/superset/`, set up by `platform/identity/superset`.

## Decisions and why

- **The finished report page is the anchor:** most people receive a report and never make one. Every message, campaign and dashboard leads to it.
- **One product with several ways in.** Three early designs (a map of the data, an editor, a question to finish) made readers choose between tools; their best parts are the Data page, the editor and Ask.
- **Ask is a sentence to finish,** because you then can't ask what the data can't answer. AI chat is never the only way in.
- **No ranking of people, no blame, no advice about one child or worker.** Software drafts, people send and decide.
- **Superset is for exploring, a report is for telling.** (The bridge between the two isn't in this copy yet.) A draft from a dashboard opens laid out; what was left out is listed first; a number that isn't one of our measures says so and gets no status.

## Still open

Test with three real colleagues: can they name the place to go first within 60 seconds? · a limit by number, such as "only below 80%" · values behind `$1`, `$2` in the shown SQL · French read by a campaign officer · first figures within 5 seconds at 400 kbit/s.
