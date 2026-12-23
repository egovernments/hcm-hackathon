# hcm-hackathon

- Read `claude/README.md` first; it maps the codebase. Update the matching file in `claude/` when you change what it describes.
- **Use subagents wherever it makes sense**. Keep single lookups and small edits inline.
  - To keep the main context lean: delegate broad reading and searching, and take back conclusions, not file dumps.
  - To work in parallel: launch independent tasks (areas, repos, files) together in one message.
  - Match the agent type and model to the task: `Explore` to locate code, `Plan` for design, `general-purpose` for multi-step work; a lighter model for mechanical work, a stronger one for design, debugging and review.
- **Ask, don't assume.** When planning or implementing, ask me directly about anything unclear. Keep asking, round after round, until the picture is clear. Don't leave gaps, TBDs or silent assumptions in a plan.
- This repo is public: never commit secrets, server addresses or data rows.
- Never push directly to `the-daily-dozen`, `main` or any other shared branch unless explicitly told to. When asked to commit, create a new branch and commit there.
- **Check the score before every push.** The organisers score the diff between `main` and `the-daily-dozen` (rules: `hackathon/README.md` on `main`, "Quality leaderboard").
  1. Run `python3 claude/check_score.py`. It runs their own script on your local files. If it says STOP, fix the cause and do not push. CI runs the same check on each pull request.
  2. Run what CI runs (`.github/workflows/recommendation-engine.yml`): ruff and the tests. Push only when all pass; a red run costs points.
  3. New code comes with its own test file. No fixed server addresses: settings come from the environment, and a missing one is a clear error.
  4. Small commits, under 400 added lines, one topic each, with a message that says what changed and the issue number (`#12`). No `wip`, `fix`, `update`. No build output. Work goes in through a pull request.
  5. **Goal: as close to 90 as we can, and no area may lose points.** Commit finished work in each three-hour block of the day (from 10:00 IST), not all at the end. Tell the user the score before and after, and what still costs points.
  6. Raise the score only with real work. No empty tests, no split files or commits just for the count, no changed commit dates, no silenced checks. Judges read the code.
