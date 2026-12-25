# User journeys

Each journey lists its steps, where it is verified, and where it breaks or gets confusing.

## J1. District supervisor closes the day (the core journey)

```mermaid
flowchart LR
  A[Open Next best action] --> B[End of day]
  B --> C[Read the headline and who has synced]
  C --> D[Decide: pick an option for each risk]
  D --> E[Look at tomorrow's targets, change if needed]
  E --> F[Confirm the plan]
  F --> G[Version 1 goes to the facility supervisor and each team]
```

- Verified: frame check (28), console deciding check (10), recommendations check (9), next-day check (16).
- Friction:
  - The screen opens on During the day. The evening user must click End of day first.
  - Three controls start the same late-data run, under three names (B-08).
  - The tabs read Decide, Change the plan, Teams and data, Today; the headings inside still say Step 1, 2 and 4, and
    the "Next" buttons follow the old order (B-07).
  - A table name from the database shows in Teams and data (B-06).

## J2. Data arrives after the plan was confirmed

```mermaid
flowchart LR
  A[Plan confirmed as version 1] --> B[Late data: flag New data available]
  B --> C[Run again]
  C --> D[Version 1 against the new figures]
  D --> E{Send a new version?}
  E -- yes --> F[Confirm version 2]
  E -- no --> G[Teams keep version 1]
```

- Verified: `tests/test_versions.py` (5), frame check, unsynced teams check (10).
- Gap: a second late run the same evening is not offered from the screen.

## J3. Morning meeting

```mermaid
flowchart LR
  A[Morning meeting in the menu] --> B[One card for each team, ranked lines]
  B --> C[Brief the teams]
  C --> D[During the day]
```

- Verified: frame check.
- Friction: when the plan was not confirmed the evening before, no notice went out; the page now says so. One figure
  is repeated in two lines of a card (B-18). There is no print view.

## J4. During the day

```mermaid
flowchart LR
  A[During the day] --> B[Who is sending]
  B --> C[Each team so far, people by code]
  C --> D[Estimate, on request]
  D --> E[Decide these: End of day]
```

- Verified: live flow (0 errors).
- Gap: the cut-off (14:00) and the field-day hours are fixed in the code (B-20).

## J5. Campaign falls behind: extend it

```mermaid
flowchart LR
  A[Risk: will not finish on time] --> B[Request one more day, or Extend the campaign]
  B --> C[Targets spread over the days left]
  C --> D[Confirm the plan again]
  D --> E[Facility supervisor sees the new end date]
```

- Verified: `tests/test_extension.py`, extension check (35).
- Friction: two entries lead here (the risk's option and the blue notice); they are not the same action. The option
  records a request upward; the notice extends at once.

## J6. Health facility supervisor reads the plan

```mermaid
flowchart LR
  A[Log in to the console] --> B[Next best action, view only]
  B --> C{Plan confirmed?}
  C -- no --> D[Told: not confirmed yet]
  C -- yes --> E[Confirmed plan, notices, team plans]
```

- Verified: console viewer check (11), campaign types check.
- Friction: the alerts list on the rules page is visible to this role, read only.

## J7. Administrator sets the rules for a campaign type

```mermaid
flowchart LR
  A[Next best action] --> B[Supervisor screen]
  B --> C[Rule sets by campaign type]
  C --> D[Choose a type, switch rules, set thresholds]
  D --> E[Saved for every campaign of that type]
```

- Verified: campaign types check (31).
- Broken expectation: the administrator has to pass through the supervisor screen (step B) to reach their page, and
  the only administrator login is also the district supervisor (B-05).

## J8. District supervisor tunes the rules of one campaign

- Steps: Rules for this campaign, switch or tune, Run the day again.
- Verified: `tests/test_ruleset.py`, campaign types check.
- Friction: "Run the day again" here and "Run again with late data" on the screen are different runs with similar
  names.

## J9. Another campaign or area

- Steps: area list for another area of the same campaign; Campaigns, Open for another campaign.
- Verified: console navigation check (15), Day 0 check for Gujarat.
- Friction: two different ways for two similar needs; coming back from the administrator pages returns to the main
  campaign, not the one you were in (B-27).

## Coverage

| Journey | Unit tests | Browser check | In CI |
|---|---|---|---|
| J1 | yes | yes | unit only |
| J2 | yes | yes | unit only |
| J3 | no | yes | no |
| J4 | yes | yes | unit only |
| J5 | yes | yes | unit only |
| J6 | yes | yes | unit only |
| J7 | yes | yes | unit only |
| J8 | yes | yes | unit only |
| J9 | no | yes | no |
