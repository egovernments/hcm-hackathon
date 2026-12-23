# Report Assistant: prototype

A clickable prototype for UI and UX review. **All data on it is made up**, there is no real sign-in,
and nothing is saved after a reload.

## Run it

`backend/run.sh`, then open http://127.0.0.1:8100/static/assistant.html. The chat screen at
http://127.0.0.1:8100/ is unchanged.

## The journey

1. **Sign in** with the demo user. No password is asked for.
2. **Choose** a tenant, then a campaign.
3. **My reports:** scheduled, in-progress and past reports, with filters, search, pause, cancel,
   download and run again.
4. **Create a report:** default reports and saved templates. The floating chat button offers the same list.
5. **Assistant:** chat on the left, preview on the right. It asks only for what it does not already
   know. In the floating chat a whole request can be typed, such as "stock issued last week in
   Province A"; what was understood shows as tags that can be changed.
6. **Preview:** appears after visible progress steps. Rename the report, show, hide and reorder
   columns, save it as a template, or ask in the chat ("only Province B", "remove ward").
   "How this was calculated" lists what is counted, the filters, columns and size.
7. **Finish:** download as Excel, CSV or PDF (PDF up to 500 rows), or schedule once, daily, weekly or
   monthly until a date.

## Look and feel

DIGIT header, breadcrumb, tabs, buttons, inputs, tick boxes and "Powered by DIGIT" branding. The drop-down
list, the reports table, the report cards and the chat are our own, in DIGIT colours.

## Code, in `frontend/src/assistant/`

| File | What it holds |
| --- | --- |
| `mockApi.js` | All made-up data and the questions asked. The real backend replaces this |
| `AssistantApp.jsx` | The page: sign-in, tenant and campaign, tabs |
| `ReportsTable.jsx`, `Catalogue.jsx` | The two tabs |
| `ChatPopup.jsx`, `HelloChat.jsx` | The assistant and the floating chat's greeting |
| `mockConversation.js` | Phrase matching in place of the conversation API. The real API replaces this |
| `ProgressSteps.jsx`, `HowCalculated.jsx` | Progress while preparing; the logic in plain words |
| `PreviewEditor.jsx`, `DeliveryPanel.jsx` | Preview changes; download or schedule |
| `files.js` | Sample Excel, CSV and PDF files |
| `useJobs.js`, `Select.jsx`, `LoginScreen.jsx` | Report list state, drop-down, demo sign-in |

## What the backend needs to provide

A starting point for the API contract, not the contract itself.

- Sign-in: verify the HCM session and return the user's name, roles and area.
- Tenants and campaigns the user may see.
- Report types, their columns and the next question to ask.
- Preview: sample rows, the row count and how the figures are calculated.
- Run and download in each format.
- Saved templates, schedules and report history, per user.

The screens will also need loading and error states when real calls replace the mock ones.

## Not done yet

- No real data, sign-in or permissions. Scheduled reports never run.
- No AI is called. Only simple phrases are understood, and the progress steps and explanation are simulated.
- English and light theme only. The phone layout is only partly checked.

## Proposed next steps

1. Connect the conversation API in place of `mockConversation.js`.
2. Short summaries from totals only.
3. Refusals that say why and offer the closest report that can be made.
4. Suggestions on opening, such as "Same as last time".
5. Safer scheduling: next run date, confirm before cancelling, undo.
