# Intent: Supervisor Next Best Action

Team: Six PM Sharp (Hari Prasad, Pradeep Kumar C M, Nikhil Mulinti).

Use case: 6, Supervisor Next Best Action ("03" in `hackathon/teams.yml`).

Scope:
- A screen and a small service for one supervisor, one campaign and one campaign day at a time.
- Reads from the shared hackathon ClickHouse database (`analytics`), read-only.
- Our own store for runs, recommendations, decisions and plans.

Target: a working demo on 24 December 2026. HCM services and shared HCM data are read-only for us.

Status: **Draft, 2026-12-22. Not yet agreed by the team.**

Evidence for what follows: the data check in [spec.md](spec.md) §3, and the frozen mock in [../mock/index.html](../mock/index.html).

## Problem

A field supervisor runs five or six teams in a health campaign. Every evening they must answer four questions with whatever data has reached the server:

1. Is today's data complete?
2. How did today go?
3. What should I do about each problem?
4. What does each team do tomorrow?

Today this is done from dashboards and phone calls. That fails in four ways:

- **Dashboards show numbers, not next steps.** The supervisor has to work out what a figure means and what to do about it.
- **Nothing records the decision.** Nobody can see later what was decided, by whom, or whether it worked.
- **A problem that is ignored disappears from view.** If a team does not answer, or a village is missed two days running, nothing brings it back.
- **Tomorrow's plan is made by hand.** A gap from today, or a mistake in typing a target, is not checked against what the teams can do.

## Proposed outcome

When this work is complete:

1. **After each day's data arrives, a run produces a short list of risks.** Each has its evidence, what happens if nothing changes, a suggested next action and other choices.
2. **The supervisor decides in one tap.** They can accept the suggestion, pick another choice, or add a recommendation of their own, down to a team or up to the district supervisor or campaign manager.
3. **Decisions become tomorrow's plan.** Each team's target and instructions follow from today's gap and the decisions. The supervisor can still change them.
4. **The plan is checked before it goes out.** An impossible figure blocks confirmation; anything unusual is flagged with a better option.
5. **An action that gets no reply comes back** with the next step up.
6. **Everything is recorded:** the run, the rule version, each recommendation, each decision, each plan version.
7. **During the day and after it,** the same screen shows progress by team and by person, a projection with its assumptions stated, a day summary and a campaign summary.

## Affected users and systems

- **People:**
  - the supervisor (main user);
  - team leads and distributors, who receive targets and instructions;
  - the district supervisor and the campaign manager, who receive what is raised upward.
- **Systems we read:** the shared ClickHouse database `analytics`.
- **Systems we do not change:** every HCM service, the HCM console, the field worker app, and the shared HCM sandbox data.
- **Systems we add:** one service with its own store, and the supervisor screen it serves.

## Constraints

These are proposed, except where a decision is cited; agreeing this intent agrees them.

- **The supervisor is the final decision-maker.** Penalties, payment exclusions and reassignments are suggestions that need the supervisor's confirmation. Nothing of that kind is applied automatically.
- **Data is treated as sensitive.** No data dumps in the repo, no attempt to re-identify anyone, aggregates in every output. People are shown by code. Household locations are not shown in the demo.
- **No secrets in the repo.** Passwords and keys are read from environment variables.
- **Shared systems are read-only.** We do not write to the shared HCM app or send real notifications.
- **Missing data warns, it does not block.** A plan built on incomplete data says so.
- **No claims the data cannot support.** The shared data has one user per device, only server-side sync times, and no boundary shapes.
- **Two days.** What is not built by the evening of 23 December is shown from the mock and said to be a mock.

## Not in this change

- Road-aware routing, maps and household markers.
- Machine-learned predictions.
- Device reassignment and sync states on the device itself.
- Changes to any HCM service or to the field worker app.
- Real notifications to phones.
- Planning before the campaign starts (microplanning). We read the targets it produced.

## Success criteria

Each criterion is checked by a test or a demo step named in [plan.md](plan.md) §5. A criterion keeps its id once it is agreed.

- **S1.** A run on one real campaign day produces recommendations from the shared data. The same run twice on the same day gives the same result.
- **S2.** Every recommendation carries its evidence, what happens if nothing changes, a suggested action, and the rule and rule version that produced it.
- **S3.** A decision is stored with who took it, when, and on which run. It survives a restart, and a later run with late data keeps it.
- **S4.** Tomorrow's plan for each team equals the planned target, plus today's gap outside the buffer, minus work done ahead, plus the effect of each decision. The totals add up.
- **S5.** The plan check blocks an impossible plan (for example 500 typed instead of 50) and flags unusual changes, with a fix for each.
- **S6.** An action that needs a reply and gets none by its check time reopens at the next step, without the supervisor asking.
- **S7.** A person outside the team completes the journey in `SUBMISSION.md` unaided, at desktop and at phone width.
- **S8.** No secrets and no data dumps in the repo. Every output is an aggregate, and people appear by code only.
- **S9.** Pointing the service at another campaign needs configuration only: the rules file, the thresholds and the team mapping. No code change.

## Open questions

Asked most important first.

- **Q1.** Which campaign and which days do we demo on? It must have rows for targets, daily progress, missed children and sync timing.
- **Q2.** Is a "team" one worker login, or a group of them? HCM has no team entity, so we hold the mapping ourselves.
- **Q3.** Are the thresholds right? Assumed for now: 5% buffer for "achieved", about 460 children a team a day, 30% for an unusual plan change.
- **Q4.** Where does the service keep its tables on the dev server?
- **Q5.** Who confirms the mapping of record statuses (refused, absent, closed household) to our risk types?
- **Q6.** What is the exact format of the `run` and `journey` blocks in `SUBMISSION.md`?

## Decisions

- 2026-12-22: our use case is Supervisor Next Best Action (Hari).
- 2026-12-22: the supervisor stays the final decision-maker for penalties, payment exclusions and reassignment (team review notes).
- 2026-12-22: no road-aware routing and no complex machine learning (team review notes).
- 2026-12-22: household location data is restricted; the demo uses sample or aggregated data (team review notes).
- 2026-12-22: device reassignment and device-side sync states are dropped from our claims, because the shared data does not hold them. Three sync states are used: received on time, received late, nothing received (data check).
- 2026-12-22: missing data warns and does not block; an impossible plan blocks (Hari, during the mock review).
- 2026-12-22: earlier days are view only; only today can be changed (Hari).
- 2026-12-22: the final plan is editable by the supervisor and is validated on the same screen before it is confirmed (Hari).
- 2026-12-22: an action with no reply must come back with a next step (Hari).
- 2026-12-22: the mock is frozen as the design for the build (Hari).
- 2026-12-22: no HCM service needs to change; teams and per-team daily targets live in our own store (finding from reading the HCM service APIs; to be confirmed by the team).
