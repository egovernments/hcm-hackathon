# Hackathon operations

Source of truth for teams, use cases and the dashboard.

| File | What it is |
|---|---|
| `usecases.yml` | The 11 use cases, with SPOC and SME panel |
| `teams.yml` | The 11 teams, members and their use-case claim |
| `scripts/build_pulse_data.py` | Reads teams.yml + recent commits, writes `docs/data.json` |
| `../docs/index.html` | The dashboard. Polls `data.json` every 3 minutes |
| `../.github/workflows/pulse.yml` | Rebuilds and deploys to GitHub Pages |

## Claim a use case

Open a PR editing your team's entry in `teams.yml`:

```yaml
- slug: your-team
  usecase: "04B"          # id from usecases.yml
```

Several teams may claim the same use case.

## Add your GitHub username

In the same PR, replace every `github: null` for your team:

```yaml
- { name: Jane Doe, github: janedoe-egov }
```

This is not optional. Commits by anyone with `github: null` cannot be matched to a
team, so the team shows zero activity on the dashboard no matter how much it ships.

## Regenerate the dashboard

```bash
python3 hackathon/scripts/build_pulse_data.py   # needs gh; writes docs/data.json
python3 -m http.server -d docs 8000             # then open localhost:8000
```

The deployed dashboard rebuilds automatically on every push to `main`, and on a
5-minute cron as a backstop. The page itself re-reads `data.json` every 3 minutes.

## Projector mode

Add `?tv=1` for a full-screen board sized for a TV in the room:

    https://egovernments.github.io/hcm-hackathon/?tv=1

All teams fit on one screen — nothing scrolls and nothing cycles, so no team
has to wait for its card to come round. Type sizes are in viewport units, so it
adapts from a 1080p TV to a 4K panel without changing anything.

## Branch policy

`main` is protected:

- **Force pushes and deletion are blocked.** Nobody can rewrite or remove the
  branch. There is no second copy of this repo, so this is the rule that
  matters most.
- **Changes reach `main` through a pull request.** No approval is required, so
  you can open a PR and merge it yourself — including at 3am. The PR exists so
  the change is visible and revertible, not to make you wait for someone.
- **Your own branches are unprotected.** Push to `team/<slug>/...` as often and
  as roughly as you like; force-push them freely.

The dashboard scans every branch, so your work shows up on the board whether or
not it has been merged to `main`.

## Quality leaderboard

`scripts/score_teams.py` scores each team and writes `docs/scores.json`; the
board reads it. Judges decide the result — this is an input, not a verdict.

**What is scored is the team's own work**, meaning `git diff main...<branch>`.
Everyone shares one repository containing the whole HCM snapshot, so anything
measured over the full tree would score the eGov codebase, identically, for
every team.

| Area | Points | Measured |
|---|---|---|
| Hygiene | 25 | no dependency or build output committed, no huge files, a README or spec, a pull request, a focused change set |
| Craft | 25 | tests alongside code, focused commits, readable commit messages |
| Platform fit | 25 | builds on HCM/DIGIT rather than beside it, configuration externalised, no hardcoded environment URLs |
| CI bonus | +10 | share of the team's own CI runs that pass, **added on top**, never subtracted |

Delivery is a bonus rather than a scored area on purpose. Scored as a fourth
area out of 100 it made adopting CI irrational: a team with a strong base
diluted it by adding an area they could not yet score well, so CI only paid
off above roughly a 76% pass rate. As a bonus, adding CI can only help.

Areas that cannot yet be measured are dropped from the denominator, so a team
is never punished for a check that has not started.

**Red flags are not points.** A committed credential or real personal data
raises a flag on the team's row for a judge to review. Health campaign data
must be synthetic. Patterns are deliberately narrow — a false accusation on a
wall display is worse than a missed one.

**Not yet ranked.** A team needs 3 commits containing code before it appears,
so a late start shows as "not yet ranked" rather than last place.

**How a team raises its score.** Each leaderboard row shows the single
highest-value thing that team could do next, with the points it is worth.
Advice every team shares is lifted into one line above the table, so a row
only ever shows what is specific to that team.

### How your score moves

It is recalculated from scratch on every push, from the current diff. Nothing
is accumulated, so the board catches up within about a minute of you pushing.

Scores go **down** as well as up, because every measure is a ratio rather than
a count. Volume does not help:

| This costs you | |
|---|---|
| Committing `node_modules/`, `dist/`, `build/`, `target/` | −5 |
| One large unfocused commit (average over 400 added lines per commit) | craft 8 → 5, or → 2 above 1,200 |
| A run of `wip` / `fix` / `update` commit messages | up to −7 |
| A newly hardcoded environment URL | −7 |

Every team can still reach 100.

Views: `?tv=1` rotates activity and leaderboard every 40s; `?tv=1&view=board`
or `&view=activity` pins one.
