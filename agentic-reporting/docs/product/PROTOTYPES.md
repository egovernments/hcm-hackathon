# What the three prototypes taught us

Before the app we have now (v1, `ui/app`) we built three prototypes of it, each with a different way in. v1 took the best of each. This page keeps what we learned, so that their code can go.

All three used made-up data. As far as we know, nobody outside our team tested them, so the judgements here are our own.

## Atlas: a map of what was recorded

**Tried.** Explore a campaign's data as a map. Pick a kind of record, such as visits, stock or side effects, see what it can tell you, combine it with another, and make a report.

![Atlas: the kinds of record drawn as countries on a map, with the links of one of them](pictures/atlas-map.png)

*Made-up data, from an older set than the one v1 shows.*

**Worked**
- One page for each kind of record, in plain words.
- Links between records shown only for the one you chose.
- "Not here yet" pages that say what is missing, and why.

**Lives on** in v1's Data page (`ui/app/src/atlas`).

**Didn't work**
- As a way in, it answers "what do we hold?". Few people ask that; they ask how the campaign is going.
- The coast and borders mean nothing, but look like real geography.

**Still worth building:** "Combine with something else", with a plain reason when two things can't be combined.

## Studio: change a report you know

**Tried.** Start from a familiar report, shown as the A4 pages it will print on. Click a part, and change it through a sentence at the side: "Rank *district* by *target achievement*, *lowest first*".

**Worked**
- Starting from a full report instead of an empty page.
- Offering only choices the data can answer, with the reason when one isn't available.
- "How is this counted?" beside every figure.
- Borrowing one part from another report, already filled in.
- Ideas for what to add, from fixed rules and without AI.
- A partner version beside the internal one, where you see which columns and parts leave.

**Lives on** in v1's Reports page and editor (`ui/app/src/Editor.tsx`, `Gallery.tsx`, `Page.tsx`, `Inspector.tsx`).

**Didn't work**
- It was made for the person who writes a report. Most people only receive one, and for them an editor is the wrong page to land on.
- It had no first and last day for the whole report. People report on a period, so v1 had to add dates to every part, file and message.
- Three columns need a wide screen. A phone can show the editor, but it isn't a good place to build a report.
- Unfinished drafts lived only in one browser.
- It had its own page about what was recorded, doing the same job as Atlas.

**Still worth building**
- A limit such as "only below 80%" in the sentence.
- One picker for one, several or all places.
- Drafts kept on the server, so they follow the person.

## Guide: ask by finishing a sentence

**Tried.** Phone first. "Show me *target achievement* *by ward* in *my district* for *this campaign*." Tap an underlined part to change it, read the answer in words, then the chart, then add it to a report.

**Worked**
- The sentence itself: you can't ask something the data can't answer.
- The answer in words before the chart.
- "Ask next", which offers the likely next question.
- "Worth checking", with the rule behind it.
- Playing a campaign day by day.
- Word search that needs no AI.

**Lives on** in v1's Home and Ask pages (`ui/app/src/guide`). The chat panel uses that code too.

**Didn't work**
- You must already know what to ask.
- Changing a sentence takes many taps on a phone.

**Still open:** its French, now in v1, needs a review by a French-speaking campaign officer.

## What we'd do differently

1. **Start from the report people receive.** We built the reading page last, although it's the page most people see. Editing and asking should have been added to it.
2. **Build one product with several ways in, not three products.** With three, a link in a message made readers choose between tools they didn't know.
3. **Put one real question from one real officer in front of each idea** before building it further. We compared designs with each other when we should have watched someone use them.
4. **Settle dates, roles and partner rules first.** They touch every page, file and message, and were the most work to add later.
5. **Test with the awkward cases from the first day:** a place that sent nothing, one with only a few records, one without a target. Missing records shown as 0% were found late, on every page.
6. **Share code from the start.** Each prototype had its own server and its own map, and every rule had to be fixed several times.
