# Screen connectivity

From a read-only walk of every page on 23 December 2026, inside the console frame and on its own: 16 page loads,
every link followed once. No link is broken; every page loads with status 200.

## Sitemap

```mermaid
flowchart TD
  C[HCM console: Next best action] --> S[Supervisor screen]
  S --> L[During the day]
  S --> E[End of day]
  S --> D[Day summary]
  S --> CS[Campaign summary]
  E --> E1[Decide]
  E --> E2[Change the plan]
  E --> E3[Teams and data]
  E --> E4[Today, team by team]
  S --> P0[Day 0, Preparation]
  S --> TP[Team plans]
  S --> MM[Morning meeting]
  S --> R[Rules for this campaign]
  S --> CA[Campaigns]
  S --> RS[Rule sets by campaign type]
  CA --> S
  CA --> R
  CA --> RS
  RS --> CA
  PR[Practice campaign] -.no page links to it.-> PR
```

## Matrix

"Framed" is inside the console; "alone" is the page on its own address.

| From | Action | Goes to | Keeps campaign and area | Status |
|---|---|---|---|---|
| Console menu | Next best action | Supervisor screen, During the day | main campaign | Works |
| Supervisor screen | Day 0 in the menu | Day 0, Preparation | yes | Works |
| Supervisor screen | a day in the menu | that day on the screen | yes | Works |
| Supervisor screen | During the day, End of day, Day summary | that view | yes | Works |
| Supervisor screen | Campaign summary | that view | yes | Works |
| Supervisor screen | Morning meeting | Team plans for the day before | yes | Works |
| Supervisor screen | Team plans for Day N | Team plans | yes | Works |
| Supervisor screen | Health facility area list | same view, other area | campaign yes | Works |
| Supervisor screen | Notices | list on top | n/a | Works, this page only |
| During the day | the estimate button | estimate under the table | yes | Works |
| During the day | "Decide these" in the estimate | End of day, Decide | yes | Works |
| End of day | a tab | that tab | yes | Works |
| End of day, Decide | an option | the risk moves to Decided | yes | Works |
| End of day | Confirm plan | version N, notices sent | yes | Works |
| Late-data flag | Run again | new run, comparison | yes | Works |
| Late-data flag | Check the plan | End of day, Change the plan | yes | Works |
| Day 0 | a day in the menu | the screen on that day | yes | Works |
| Day 0 | Supervisor screen, Campaigns, Rules (links in the page) | those pages | yes | Works, repeats the menu |
| Team plans | "Go to End of day to decide" | the screen, today | yes | Lands on During the day, not End of day (B-26) |
| Team plans, Morning meeting | a day in the menu | the screen on that day | yes | Works |
| Rules for this campaign | the type's set | Rule sets, that type | n/a | Works |
| Campaigns | Open | the screen for that campaign | yes | Works |
| Campaigns | Rules | Rules for that campaign | yes | Works |
| Campaigns | a type's set | Rule sets, that type | n/a | Works |
| Rule sets | "One campaign" card | Campaigns | n/a | Works |
| Rule sets, Campaigns (framed) | Back to the supervisor screen | the screen | main campaign only | Works; the campaign you came from is lost (B-27) |
| Rule sets (alone) | back to the screen | none | n/a | No way back except through Campaigns, Open (B-19) |
| Practice campaign | any button | nothing | n/a | Dead: the service answers 404 (B-13) |

## What the walk found

| Finding | Pages | Register |
|---|---|---|
| A page no other page links to, with four buttons that do nothing | Practice campaign | B-13 |
| The same destinations listed two or three times in the frame | Day 0, Rules, Team plans, the screen | B-10 |
| The area list is in the top bar on the screen and in the menu elsewhere; missing on the administrator pages | all | B-11 |
| The notices list exists on the screen only | Day 0, Team plans, Rules | B-09 |
| The page is wider than a 390 px phone screen | Campaigns, Rule sets | B-15 |
| One 404 in the browser log (the site icon) | Team plans, Practice | B-21 |

## Not covered by the walk

Links that only appear after an action (after confirming, after extending) are covered by the browser checks, not by
this walk. The walk ran without a login, which the service treats as the district supervisor; the view-only role is
covered by the console viewer check.
