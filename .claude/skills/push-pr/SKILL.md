---
name: push-pr
description: Commit, push and open a pull request into the-daily-dozen, or pull the latest team branch, following the team's rules in CLAUDE.md. Use whenever the user asks to commit, push, raise or update a PR, pull, or sync the branch.
argument-hint: "[push | commit | pull | what to include]"
---

Request: $ARGUMENTS

The rules come from "Limits" in `CLAUDE.md`. If that section and this file differ, follow `CLAUDE.md` and tell the user.

## What a request allows

| The user says | Do |
|---|---|
| commit | Steps 1 to 4. Do not push. |
| push, raise a PR | Steps 1 to 7. |
| pull, sync | Only "Pull" below. |

- "Push" means a new branch and a pull request into `the-daily-dozen`. Push straight to `the-daily-dozen` only when the user names that branch as the place to push.
- Never push or open a pull request to `main` or another team's branch. `gh pr create` picks `main` by default, so always pass `--base the-daily-dozen`.
- Merge a pull request only when the user asks for the merge.
- Never force-push, skip hooks, change commit dates or throw away the user's work.

Start every shell command that contacts GitHub with `. .claude/skills/push-pr/scripts/github-https.sh &&`. Shell settings do not last between calls.

## Push

1. **Look.** Fetch `origin`, then read `git status`, the full diff and every new file. Sort the changes by topic.
   - Include what the user named, or what this conversation worked on. If other changes are present and it is unclear whether they belong, ask once, listing them by topic. Leave the rest uncommitted and name it in the report.
   - Unfinished work stays out unless the user says otherwise.

2. **Check the content.** The repo is public. Stop and tell the user if you find:
   - secrets, tokens, server addresses, real data rows, or private details about people (synthetic data only, in tests too);
   - build output, very large files, or local dev setup (`index.html`, `globalConfig.js`, `start-dev.js`);
   - new code without its own test file, or a fixed address where a setting from the environment belongs. Write the missing test or fix the setting, then continue;
   - code that rebuilds something an HCM/DIGIT service already does, or a change that removes a secret, package or code scan from CI.

   Also check that the matching file in `claude/` is up to date, and that decisions are logged in `health-campaign-services/insights-engine/docs/HACKATHON_CONTEXT.md` section 7.

3. **Branch.** If the current branch is a feature branch with an open pull request on this same topic, stay on it and merge `origin/the-daily-dozen` if it is behind. Otherwise run `git switch --no-track -c the-daily-dozen-<topic> origin/the-daily-dozen`. The name must start with `the-daily-dozen-`, because the score counts pull requests by that prefix.
   - Uncommitted changes come along. If git refuses because they overlap with newer team work, stop and explain; do not stash or force.
   - If the current branch has local commits that are not on GitHub, tell the user before leaving them behind.

4. **Commit.** Stage files by name, never `git add -A`. One topic per commit, under 400 added lines each.
   - Message: `type(scope): what changed (#issue)`, with type `feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `build`, `ci` or `perf`. No `wip`, `fix` or `update` on its own.
   - Find the issue with `gh issue list --search "the-daily-dozen in:title"`. If none fits, ask; do not invent a number or open an issue unasked.
   - Split only along real topics. If one piece cannot sensibly go under 400 lines, say so in the report.
   - Add the attribution lines the session gives for commits.

5. **Run the checks** on the commit: `.claude/skills/push-pr/scripts/checks.sh` (about half a minute; a few minutes the first time, while Docker downloads images). It runs the score check, and the steps of `.github/workflows/recommendation-engine.yml` when the change triggers them. If that workflow has changed since the script was written, run its new steps too.
   - For code that CI does not cover (field app, `insights-engine`, web), also run that area's own tests and linter on the changed parts.
   - On STOP or any failure: fix the cause, commit, run again. Do not push until everything passes. If a check cannot run, say which one and ask before pushing.
   - Raise the score only with real work: no empty tests, no commits split for the count, no silenced checks.

6. **Push and open the pull request.**
   - `git push -u origin <branch>`
   - If the branch has no open pull request: `gh pr create --base the-daily-dozen --head <branch> --title ... --body-file ...`. If it has one, update its description when the scope changed.
   - Body: "Part of #issue", **What changes**, **Checked** (what ran and its result, score before and after), **Not checked**. Add the attribution line the session gives for pull requests.

7. **Watch CI** with `gh pr checks <number> --watch`. If a run fails because of this change, fix it, repeat steps 4 to 6 and watch again. Some changes trigger no CI; say so.

Then report: the pull request link, what went in, what stayed uncommitted, the score before and after, what still costs points (for steady progress, how many three-hour blocks have a commit), whether `SUBMISSION.md` is missing or out of date, the CI result, and that the pull request is waiting for a merge.

## Pull

1. Fetch `origin` and show what is new: `git log --oneline HEAD..origin/the-daily-dozen`.
2. On `the-daily-dozen`: `git merge --ff-only origin/the-daily-dozen`. On a feature branch: `git merge origin/the-daily-dozen`. Never rebase a branch that is already on GitHub.
3. If uncommitted changes overlap, or a conflict needs a choice between two people's work, stop, show the files and ask. Do not stash, reset or pick a side silently.
4. Report what came in, in plain words.
