# Frontend plan

Read `00-shared-context.md` first. React component in `hackathon/reporting/frontend`, usable on any screen.

Layout: one chat thread. Questions appear as choice buttons; the preview is a card with editable columns and filters, a "Sample data" label, the estimated size and a Generate button; the result appears in the same thread.

Open question before starting: must it use DIGIT UI components?

| Stage | Do | Output | Done when |
| --- | --- | --- | --- |
| 1 | Layout: chat, table, column picker, using mock data | Screen | Ticking a column changes the table |
| 2 | Connect run and result APIs; logic and SQL panel | Real report | Loading, empty and error states work |
| 3 | Chat with follow-ups, questions and refusals; suggested questions; user switcher | Conversation | Chat and picker stay in step |
| 4 | Filters, cycle selector, trend chart, summary, progress bar, save and export | Full report view | A field user can do it without help |
| 5 | Email, schedule and alert dialogs; audit view | Sharing | Demo path works end to end |

Keep it simple for field users: large controls, keyboard access, plain labels, readable on a small screen. Mask restricted values in the demo.
