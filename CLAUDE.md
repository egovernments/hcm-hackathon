# The Daily Dozen: Supervisor Next Best Action

We build the whole product. The official brief is loaded here if you have the local copy:

@health-campaign-services/insights-engine/docs/brief/OFFICIAL_BRIEF.md

If it isn't there, say so and ask for it before answering anything about requirements. Our summary is `health-campaign-services/insights-engine/docs/HACKATHON_GUIDELINES.md` section 5.

## Before you recommend, record or build anything

1. **Quote the brief.** Find the line that covers it. If no line does, say "the brief doesn't say".
2. **Conflict first.** If your answer goes against the brief or a `USER` decision, open with that. Missing data is not a reason to drop a requirement: build it, use a labelled stand-in, and say what is missing.
3. **Check everything that uses it:** ruleset JSON and schema, engine, Postgres tables, field app, Superset, and parts we still have to build (rule editing, feedback report, API, push).
4. **Rework is not a con.** We are in a hackathon and nothing uncommitted is in use. Never count changing our own uncommitted work (JSON, schema, engine, guide, docs) as a reason against an option. Recommend the best end result. Committed code and production are different: say what would be affected.
5. **Name the user of anything you add.** No field, table or file without saying what reads it.

## In the answer

- Answer the question asked, first, in plain words a non-developer can follow.
- Separate what is **tested**, what you **read in code**, and what is **your opinion**. Tests on made-up data are not proof on real data.
- Say what you did not check.
- If you were wrong, say so and correct the files in the same turn.

## Recording decisions

- Log every decision in `health-campaign-services/insights-engine/docs/HACKATHON_CONTEXT.md` section 7, in the same turn, with its source: `BRIEF`, `USER`, `CLAUDE` (a guess the user has not confirmed) or `UNTRACED`.
- Never present a `CLAUDE` or `UNTRACED` row as settled. Ask before building on it.
- The penalty model is in scope but undecided. Don't propose a design until the user decides.

## Limits

- Push only to `the-daily-dozen`, and only when asked.
- This repo is public: no secrets, server addresses, data rows or private details about people.
