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
- This repo is public: no secrets, server addresses, data rows or private details about people.
- **Check the score before every push.** The organisers score the diff between `main` and `the-daily-dozen` (rules: `hackathon/README.md` on `main`, "Quality leaderboard").
  1. Run `. .claude/skills/push-pr/scripts/github-https.sh && ~/.venvs/score/bin/python claude/check_score.py`. One-time setup: `python3 -m venv ~/.venvs/score && ~/.venvs/score/bin/pip install pyyaml`. It runs their own script on your local files. If it says STOP, fix the cause and do not push.
  2. Run what CI runs (`.github/workflows/recommendation-engine.yml`): ruff and the tests. Push only when all pass; a red run costs points.
  3. New code comes with its own test file. No fixed server addresses: settings come from the environment, and a missing one is a clear error. Call existing HCM/DIGIT services instead of rebuilding them. Synthetic data only, in code and tests too. Keep the secret, package and code scans in CI.
  4. Small commits, under 400 added lines, one topic each, with a message that says what changed and the issue number (`#12`). No `wip`, `fix`, `update`. No build output. Work goes in through a pull request from a branch whose name starts with `the-daily-dozen-`; the score counts pull requests by that prefix.
  5. Steady progress (10 points) is the share of three-hour blocks, counted from our first commit, that contain a commit. When finished work is sitting uncommitted, remind the user; commit only when they ask.
  6. Before the nightly review at about 22:00 IST, remind the user if `SUBMISSION.md` is missing or out of date. No test login in it: this repo is public.
  7. Tell the user the score before and after, and what still costs points.
  8. Raise the score only with real work. No empty tests, no split files or commits just for the count, no changed commit dates, no silenced checks. Judges read the code.
