# AI system card: campaign assistant

| | |
|---|---|
| Purpose | Answer questions about planned health campaigns from the calendar's data |
| Model | `claude-haiku-5-5`, set by `CLAUDE_MODEL` |
| Can do | Read campaigns, clashes, free days, changes and the guide |
| Cannot do | Change anything, contact anyone, decide which campaign moves, give medical advice |
| Sent to Claude | The question with personal details removed, and campaign facts: name, type, place, dates, organisation, source |
| Never sent | Records of people, workers' names, logins |
| Kept here | Question without personal details, outcome, cost, rating |

## What can go wrong, and what stops it
| Risk | Protection | Checked by |
|---|---|---|
| Wrong number | Numbers and dates are compared with what was looked up; one retry, then the sentence is left out | `test/answers.test.js` |
| Orders hidden in a campaign's name | Names are treated as data; there is nothing it could change | `planted` in `evals/questions.json` |
| Personal details typed in | Known patterns, such as phone numbers and email addresses, are removed before saving or sending | `test/answers.test.js` |
| Abuse | Fixed polite answer, neither sent nor saved | `test/answers.test.js` |
| Out-of-date data | The copy is refreshed on a timer | `test/sources.test.js` |
| Cost runs away | Daily limits in questions and cents | `test/answers.test.js` |
| Claude is down | Simple answers without AI from the same data | `test/simple.test.js` |

A person always decides. The screen says answers are written by AI and should be checked.
