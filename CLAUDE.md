# hcm-hackathon

- Read `claude/README.md` first; it maps the codebase. Update the matching file in `claude/` when you change what it describes.
- **Use subagents wherever it makes sense**. Keep single lookups and small edits inline.
  - To keep the main context lean: delegate broad reading and searching, and take back conclusions, not file dumps.
  - To work in parallel: launch independent tasks (areas, repos, files) together in one message.
  - Match the agent type and model to the task: `Explore` to locate code, `Plan` for design, `general-purpose` for multi-step work; a lighter model for mechanical work, a stronger one for design, debugging and review.
- **Ask, don't assume.** When planning or implementing, ask me directly about anything unclear. Keep asking, round after round, until the picture is clear. Don't leave gaps, TBDs or silent assumptions in a plan.
- This repo is public: never commit secrets, server addresses or data rows.
- Never push directly to `the-daily-dozen`, `main` or any other shared branch unless explicitly told to. When asked to commit, create a new branch and commit there.
