---
name: hcm-hack-commit
description: Branch, commit and open PRs in the hcm-hackathon repo following its branch policy and so the hackathon dashboard credits the team — team/<slug>/<topic> branches, protected main, commit-message style, teams.yml GitHub usernames and use-case claim. Use when asked to commit, create a branch, push, open or merge a PR, claim a use case, or when the team shows no activity on the hackathon dashboard.
---

# HCM hackathon commit

## Standing rules

- Commit only when asked in the current turn; **never push unless asked**.
- Commit only what is staged. Don't `git add` extra files and never
  `git stash` (people keep local debug edits uncommitted).
- **No `Co-Authored-By` trailer.**
- Never commit: `.env*`, `key.properties`, keystores, `*.tfstate`,
  `pubspec_overrides.yaml`, `.fvm/`, `.fvmrc`, `node_modules/`, `build/`,
  `dist/`, or a locally regenerated `docs/data.json`. Warn if staged.

## Branch policy (from `hackathon/README.md`)

- Work on `team/<slug>/<topic>` (team Unknown: `team/unknown/<topic>`).
  These branches are unprotected — force-push is fine there.
- `main` is protected: no force-push, no deletion, changes land only via PR.
  No approval is required, so a PR can be self-merged — but merge only when
  the user asks.
- Never commit directly on `main`. If on `main`, create the team branch first.
- `origin` also has one branch per team named after the slug (`unknown`,
  `dastak`, ...). Because `refs/heads/unknown` exists, git cannot create
  `unknown/<topic>` (locally or on GitHub) — the names clash. Use
  `team/unknown/<topic>`, branched from `unknown` or `main` as the user says.

## Message style

Match this repo's history (`git log --format=%s -20`): one imperative
sentence, capitalised, no trailing period, ≤ 72 chars, describing the
behaviour change — e.g. `Flag deliveries logged faster than walking speed`.
No Conventional-Commit prefixes. Add a body only when the reason isn't obvious.

## Dashboard attribution — check before the first push

`hackathon/scripts/build_pulse_data.py` credits a commit only if its GitHub
**author login** is in the team's `members` in `hackathon/teams.yml`.
GitHub derives that login from the commit's author email, so:

1. The author's GitHub username must replace `github: null` in teams.yml.
2. `git config user.email` must be an email verified on that GitHub account
   (can't be checked locally without `gh auth`; ask the user to confirm).

If either is missing, tell the user the team will show zero activity.

## Claiming a use case / adding usernames

One small PR to `main` editing only the team's entry in `hackathon/teams.yml`:
set `usecase: "<id>"` (ids from `hackathon/usecases.yml`, quoted) and fill
`github:` values. Confirm the exact values with the user before committing.

## Steps

1. `git branch --show-current`; `git diff --cached --stat`; `git diff --cached`.
   Nothing staged → ask what to stage.
2. Check staged files against the never-commit list.
3. Commit with a heredoc message; show `git log -1 --stat`.
4. Push / PR only if asked: `git push -u origin <branch>`; then
   `gh pr create --base main` (needs `gh auth login`; if not logged in, give
   the user the compare URL instead).
