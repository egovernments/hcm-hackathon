# The Daily Dozen: Supervisor Next Best Action

We build the whole product. The official brief is loaded here if you have the local copy:

@health-campaign-services/insights-engine/docs/brief/OFFICIAL_BRIEF.md

If it isn't there, say so and ask for it before answering anything about requirements. Our summary is `health-campaign-services/insights-engine/docs/HACKATHON_GUIDELINES.md` section 5.

## Working in this codebase

- Read `claude/README.md` first; it maps the codebase. Update the matching file in `claude/` when you change what it describes.
- **Use subagents wherever it makes sense**. Keep single lookups and small edits inline.
  - To keep the main context lean: delegate broad reading and searching, and take back conclusions, not file dumps.
  - To work in parallel: launch independent tasks (areas, repos, files) together in one message.
  - Match the agent type and model to the task: `Explore` to locate code, `Plan` for design, `general-purpose` for multi-step work; a lighter model for mechanical work, a stronger one for design, debugging and review.
- **Ask, don't assume.** When planning or implementing, ask me directly about anything unclear. Keep asking, round after round, until the picture is clear. Don't leave gaps, TBDs or silent assumptions in a plan.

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
- Never push directly to `the-daily-dozen`, `main` or any other shared branch unless explicitly told to. When asked to commit, create a new branch and commit there.
- The two lines above come from different team members and disagree on where to push. Until the team settles it, ask which branch before every push.
- This repo is public: no secrets, server addresses, data rows or private details about people.
