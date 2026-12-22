# The journey: from a question to an action, and back

For anyone building a screen. Each step gives the user's question, what the screen must answer, and the exact words for when things go wrong. Words in `{braces}` are filled from the data.

Nothing here was tested with real users. It rests on the use case and the usual shape of campaign reports.

## The people

| Person | Demo role | Where and when | Comes for | Would give up if |
|---|---|---|---|---|
| **District data officer** (Daniel) | `district` | Laptop, every evening of the campaign | A daily report for the district, and answers to questions from above | It asks which table to use |
| **Programme manager** (Aminata) | `state` or `national` | Between meetings, often from a message | Is it on track, where not, who acts? | The answer is below three charts |
| **Supervisor** | `supervisor` | Phone, in sunlight, weak signal | Where do my teams go tomorrow? | It is slow, small or about other areas |
| **Partner** | `partner` | Laptop, weekly or after the campaign | A figure they can quote, and what it means | Two reports disagree with no reason given |
| **Data analyst** | `analyst` | Laptop, all day | Fewer one-off requests; checking others' logic | The query is hidden |

## The journey at a glance

| Step | User's question | Done when |
|---|---|---|
| 1 Discover | What is here? What can I get? | They open a report or a thing within a minute |
| 2 Understand | What does this mean? Can I trust it? | They can say what one record is and how fresh it is |
| 3 Borrow | Has someone already made this? | They start from a report, not a blank page |
| 4 Build | How do I make it mine? | The preview shows their area, dates and measures |
| 5 Check | Is this number right? | They can explain it to their manager |
| 6 Save as template | Can we use this again tomorrow? | A colleague can run it for another area |
| 7 Share or schedule | Who gets it, how, and when? | They know exactly who will see what |
| 8 Receive | What is this telling me? | The main point is clear without opening a file |
| 9 Act | What should I do, and who does it? | A place, a next step and a role are named |
| 10 Come back | What changed? | They see the difference since last time |

The shortest good path for Daniel is 1 → 3 → 7: open, pick "Areas that need a look", send. Steps 4 to 6 must never block it.

## 1. Discover

**The screen must answer:** which campaign and area am I in; how fresh is it; which reports can I open now; what kinds of data exist.

- First view, top to bottom: one line saying what this is, campaign and area, questions I can ask, ready reports, then the data itself.
- Say it in words: "See what your campaign has recorded, and turn it into a report."
- Show what does **not** exist yet, marked "Coming" or "Needs data", so nobody hunts for it.

| Person | What comes first |
|---|---|
| District data officer | Today's reports for the district, then areas that need a look |
| Programme manager | How the campaign is going, by area |
| Supervisor | Their own communities, worst first |
| Partner | Reports published for partners |
| Data analyst | Things, links and measures; what is waiting for a check |

## 2. Understand

**The screen must answer:** what one record is; what is inside; a few example values; what it links to; what is missing.

- One sentence each, from the catalogue's `plain` text. "Delivery visits: one row each time a team visits a household."
- Show the count and the dates covered. Show gaps too: records with no area are a real group, called "No area recorded". Never drop them silently.
- Define a measure in words with its formula. The same name can mean different things: treatment coverage is treated ÷ records, target achievement is treated ÷ target. Never print plain "Coverage".

## 3. Borrow

**The screen must answer:** what question the report answers; who it is for; a true preview; what I can change.

- Each report shows: its question, who for, when used, where it comes from (standard, made by a colleague, mine), last run.
- The button is "Use this report". It makes a copy; the original stays untouched. Say so: "This is your copy. The original has not changed."
- If something in the original is not open to this person, name what was left out.

## 4. Build

**The screen must answer:** what am I measuring; for where and when; split by what; what does it look like now.

- Order of choices: what → where → when → split by → how it looks. Each has a working default, so there is a report from the first moment.
- Offer only choices that work with what is already picked. Show the others greyed with the reason.
- The preview uses real data and updates after each change. While it loads, keep the last result, marked "Updating".
- Suggest two or three measures, with a reason: "Often read together with Refused visits". Suggestions are never added on their own.
- Undo always works. Leaving keeps a draft.

## 5. Check the logic

**The screen must answer:** in words, how was this counted; from how many records; what was left out; what does the query look like.

- "How is this counted?" sits next to every number. It opens four layers, simplest first: a sentence, the formula, the records behind it, the SQL.
- Example, on today's synthetic data for ward W1: "16% of visits were refused. That is 37 of 232 visits. Formula: visits marked refused ÷ all visits."
- An outlier says why it was flagged: "41% of visits refused here (18 of 44). The whole campaign: 10%."
- Checking is a person's job. Before the first share, ask once: "Have you checked how this is counted?" with "Show me" and "I have checked". Record who and when. Never tick it for them.

## 6. Save as a template

**The screen must answer:** what stays fixed; what the next person chooses; who can find it.

- Ask only for a name, the question it answers and who can use it.
- Say what changes: "Area and dates will be chosen each time. Measures and layout stay the same."
- A template keeps no figures, only the recipe.
- "Save" keeps a report for me. "Save as a template" lets others reuse it. "Publish" puts it in the library as a standard. Use these three words, always with these meanings.

## 7. Share or schedule

**The screen must answer:** who gets it; which version; which area; what they will see; when; how to stop it.

- Before sending, show the message exactly as it will arrive, and a line such as: "2 people will get the partner version for {area}. It leaves out the data-quality columns."
- Sharing never widens access: a link shows each person only what they may see. A file is a fixed copy, so build it with the recipient's limits, not the sender's.
- A schedule needs an end. Default: the last day of the campaign.
- A schedule says what happens on a bad day: "If no new data has arrived, send a short note instead of the report."
- Email, WhatsApp and SMS are **simulated** in this build. Say so on the button's own screen: "Test only: this goes to the test inbox, not to real people."

## 8. Receive

**The screen must answer:** what is the point; is it about my area; as of when; what next.

- First line is the finding, not the report's name: "3 areas need a look in {campaign}".
- SMS: one finding, one place, one link. No table. Never details about a person.
- Always print: campaign, area, dates, "Data up to {time}", who sent it, version (internal or partner).
- For a partner, define each measure on the page itself.

## 9. Act

**The screen must answer:** where first; what to check there; who does it; did we decide.

- Offer a next step to consider, never an order: "Worth checking: was the community told about the campaign before the visit?"
- Say when a cause is not known: "The data shows that visits were refused. It does not show why."
- Let the reader add a note: issue, status, priority, role responsible. This fills the issues log that daily reports already carry. Use roles or codes, never names. (Planned; not in the contract's report format.)

## 10. Come back

**The screen must answer:** what changed since I last looked; is the thing I acted on better; is my scheduled report still going out.

- "Since {date}: 2 areas improved, 1 is new on the list."
- Compare like with like: same measure, same definition. If a definition changed, say so and do not draw one line through the change.
- After the campaign, the same report becomes "whole cycle", with one tap.

## When things go wrong

Use these words exactly. Every message says what happened, then gives a way on. Don't say "error", "null", "query", "invalid", "oops" or "sorry".

| Key | When | Words | Buttons |
|---|---|---|---|
| `no-data` | Nothing matches the choices | **Nothing recorded for these choices.** No {thing} in {area} between {from} and {to}. | Try all dates · Try a wider area |
| `no-data-yet` | Campaign has not started or sent anything | **No data yet.** This report fills in when the first {thing} arrive. | See an example |
| `not-reported` | An area expected to report has not | **Not reported.** Nothing has arrived from {area} since {time}. This does not mean zero. | See areas that reported |
| `low-activity` | Fewer than 10 records | **Low activity.** Only {n} records, so a percentage could mislead. | Show the {n} records · Use a wider area |
| `too-few` | Fewer than 30 in an outlier check | **Too few to judge.** {n} {thing} here. We need at least 30 to say whether an area is unusual. | Use a wider area |
| `no-target` | No target set | **No target set for {area}.** We can show what was done, but not the share of a target. | Show the count |
| `no-place` | Records without an area | **{n} records have no area.** They are in the total but not in any area. | Show them |
| `stale` | Newest record is older than expected | **This may be out of date.** The newest record is from {time}. Phones that have not sent their data are not counted. | See who has not sent data |
| `stale-unknown` | We can't tell what is missing | **Data up to {time}.** We cannot tell whether some phones still have data to send. | |
| `cannot-combine` | No link between two things | **These two cannot be combined.** {A} and {B} are recorded separately, with nothing that links them. | Show them side by side · Pick something else |
| `not-connected` | A real link that isn't set up yet | **Not connected yet.** {A} and {B} are linked in real life, but this link is not set up here. | Pick something else |
| `double-count` | Combining would multiply rows | **This would count some {thing} more than once.** One {A} can have many {B}. | Use {suggested measure} |
| `unknown-measure` | Asked for something not defined | **We do not measure "{words}" yet.** The closest we have: {nearest}. | Use {nearest} · Ask for a new measure |
| `no-time` | Trend asked of undated records | **{Thing} have no dates, so we cannot show a trend.** | Show the total |
| `too-big` | Query too heavy | **That is too much to show at once.** | Use weeks instead of days · Pick fewer areas |
| `cut-list` | List is cut short | **Showing the first {n}.** There are more. | Download all |
| `not-allowed-area` | Area outside their reach | **You can see {own area}.** {Other area} is outside it. | Go to {own area} · Ask for access |
| `not-allowed-detail` | Detail is hidden from the role | **This detail is not open to your role.** You can see totals by {level}. | Show totals |
| `not-allowed-partner` | Partner opens an internal report | **This is an internal report.** Reports for partners are in the library. | See partner reports |
| `personal` | Asks for a name, phone number or one person | **Reports show counts, not people.** We never show names or phone numbers. | Show counts by area |
| `share-wider` | Recipient may see less than sender | **{Recipient} will see less than you.** They can see {their area} only. | See their version |
| `send-failed` | A message did not go | **Not sent to {channel}.** The report is saved. | Try again · Copy the link |
| `offline` | No connection | **You are offline.** This is the copy from {time}. | Try again |
| `down` | Data service is not answering | **We cannot reach the data right now.** Your report is safe. | Try again |
| `simulated` | Simulated figures or sending | **Example data.** These figures are made up for the demo. | |
| `chat-off` | Chat box before it is switched on | **Asking in your own words is coming.** For now, pick a question below. | |

"Ask for access" and "Ask for a new measure" need someone to receive them. Until that exists, leave the button out and write who to ask.

### Messages for each refusal from the data API

`/explain` returns a `code`. Show our words, and keep the technical text under "Details for analysts".

**A refusal doesn't always mean impossible.** First check the catalogue's `links`: if every step from the measure's thing to the other is `many_to_one`, show `not-connected`. Otherwise use the table.

| Code | Message |
|---|---|
| `NO_JOIN_PATH`, `NEEDS_JOIN` | `cannot-combine` |
| `FANOUT_REFUSED` | `double-count` |
| `UNKNOWN_MEASURE`, `UNKNOWN_DIMENSION`, `UNKNOWN_ENTITY` | `unknown-measure` |
| `NO_TIME` | `no-time` |
| `TIME_DIMENSION`, `NEEDS_TIME_RANGE`, `WRONG_ENTITY` | Our bug: the screen should not have offered it. Fix the query; show `down` meanwhile |
| `OUT_OF_SCOPE` | `not-allowed-area` |
| `NOT_PERMITTED`, `ACCESS_HIDDEN` | `not-allowed-detail` |
| `TOO_HEAVY` | `too-big` |
| `UNAVAILABLE`, `TENANT_REQUIRED` | `down` |
| `NOT_SUPPORTED` | `cannot-combine`, or the reason given in plain words |

## Which failures matter at which step

| Step | No data | Too few records | Stale sync | Refused question | Not allowed |
|---|---|---|---|---|---|
| 1 Discover | `no-data-yet`; still show the catalogue | Badge on the area | Time in the header | `chat-off` | Hide other areas, name own area |
| 2 Understand | "0 records so far" on the thing | Show the count | "Newest record" on each thing | n/a | Field shown as "Hidden for your role" |
| 3 Borrow | Preview says `no-data`; the report still opens | Mark affected rows | Time on the preview | Name the part that cannot run | `not-allowed-partner` |
| 4 Build | `no-data` with a wider choice | `low-activity` or `too-few` | `stale` above the preview | `cannot-combine`, `double-count` | `not-allowed-area`, `not-allowed-detail` |
| 5 Check | Show the filters that emptied it | Show n next to each % | List what is missing, if known | Show the reason | Formula stays visible; rows may not |
| 6 Save | Allowed: a template needs no data | n/a | n/a | Do not save a section that cannot run | "You can save this for yourself, but not publish it." |
| 7 Share | Warn: "This report is empty today." | Print the badge | Print the time; ask before sending | n/a | `share-wider` |
| 8 Receive | A short note, no empty tables | Print the badge | First line says so | n/a | Open their own version |
| 9 Act | "Not reported" is itself something to act on | Suggest a visit, not a verdict | Chase the sync first | Say what is unknown | Pass to the role that can see it |
| 10 Return | "Nothing new since {date}." | No arrows on small numbers | Do not call it a drop | "This measure changed on {date}." | "Your access changed. You now see {area}." |

## Limits in today's data

- Port 8510 has no targets, no team codes and no record of which phones have synced. So `no-target`, `not-reported` and the first form of `stale` cannot be computed there yet; use `stale-unknown`.
- Its data ends on 2026-09-01. Pass `now=2026-09-01T00:00:00Z`, or "last 7 days" will look empty.
