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

`scripts/score_teams.py` writes `docs/scores.json`; the board reads it. Judges decide the result —
this is an input, not a verdict.

**What is scored is the team's own work**, meaning `git diff main...<branch>`.
Everyone shares one repository containing the whole HCM snapshot, so anything
measured over the full tree would score the eGov codebase, identically, for
every team.

| Area | Points | Measured |
|---|---|---|
| Code quality | 10 | tests alongside code. Assertion counts are published next to the file count so a suite's substance is visible, but are not scored — see below. The area was 20 while half of it waited on a linter; that half is now out of the rubric rather than sitting in it unreachable |
| Builds | 15 | share of the team's own CI runs that pass. **Counted only when it helps you**: adopting CI can never lower your score |
| Security & privacy | 20 | **10** for being clean — credentials are checked by **trivy**, run over the lines you added; personal data by pattern, because no scanner looks for Aadhaar or Indian mobile numbers. **10** for evidence you actually check: a dependency or secret scan running in CI (gitleaks, osv-scanner, pip-audit, trivy, semgrep…), or a written privacy note |
| Reusability | 15 | a real call or import against an HCM/DIGIT service in your own code — a path containing "hcm" is not integration; settings externalised; no hardcoded environment URLs |
| Commit quality | 10 | structured messages, focused commits, issue references |
| Hygiene | 10 | no build output or huge files committed, work goes through a PR |
| Steady progress | 10 | work spread across the event rather than one burst |

**Red flags are not points.** A committed credential or real personal data
raises a flag for a judge to review. Health campaign data must be synthetic.
Patterns are deliberately narrow: a false accusation on a wall display is
worse than a missed one.

**Credentials are scanned, not guessed.** `trivy fs --scanners secret` runs
over the lines each team added. A hand-written regex decided this before, and
it missed a JWT sitting in a committed Postman collection.

**Misconfiguration findings are reported, never scored.** Trivy raises five
CRITICALs on a `Dockerfile.template` whose entire purpose is to keep secrets
out of the image. Scoring raw severity would have handed the largest penalty
in the event to the most careful handling of secrets in it. Treat them as a
to-do list, not a verdict.

**Assertions are counted, not scored.** The file count alone is a weak
signal: one team has 23 test files holding 48 assertions between them, another
has 23 holding 504. Both numbers are now published so a judge can see the
difference. They are not scored, because scoring them means deciding which
files are tests, and by filename alone that keeps being wrong -- `conftest.py`,
`__init__.py`, `seed.sql`, a 112-line fakes module and a `.gitignore` all live
under `tests/` and assert nothing by design. Penalising those would punish
teams for structuring a suite well.

**A named scanner is not a running scanner.** The scan half of Security now
needs the team's own CI to have gone green, so a workflow that mentions
gitleaks in a comment cannot score the same as one that runs it. A written
privacy note still stands alone; it needs no CI.

**The whole diff is measured.** The file list comes from git, not from
GitHub's compare API, which returns at most 300 files — it was hiding 143 of
one team's files and 334 of another's from every area of the rubric at once,
tests and hygiene included, not just from the secret scan.

**The rubric adds up to 90, and 90 is reachable.** It was 100, ten of which
were reserved for lint. Lint is not being scored: the polyglot scanner that
could run across Java, Python and JavaScript is a security scanner rather
than a linter, and it reported nothing at all in one team's 119 Java files
and nothing in another's 60 Python files -- so "fewer findings is better"
would have given full marks to the team in last place. Rather than advertise
a 100 nobody could reach, those ten points have left the rubric. No team's
score or rank changed; the denominator did.

**Scores are points earned out of the rubric, not a percentage of what happens
to be measurable.** Rescaling put teams on different denominators — 89 out of 90 and
68 out of 75 both displayed in the nineties — so the numbers were not
comparable, and a quarter of the rubric going unmeasured still read as near
perfect. Points that cannot be earned yet are simply not earned; nothing is
deducted, so adopting CI remains purely additive.

**Not yet ranked.** A team needs 5 commits containing code. The agreed bar is
"5 commits + 1 build"; the build half is not enforced because no team has CI
yet and it would leave the leaderboard empty. It can be switched on by
setting `REQUIRE_BUILD = True` once teams have adopted CI.

### How your score moves

Recalculated from scratch on every push, from the current diff, so the board
catches up within about a minute.

Scores go **down** as well as up, because every measure is a ratio rather than
a count:

| This costs you | |
|---|---|
| Committing `node_modules/`, `dist/`, `build/`, `target/` | −4 |
| One large unfocused commit (over 400 added lines per commit on average) | commit quality −1 to −2 |
| A run of `wip` / `fix` / `update` messages | up to −6 |
| A newly hardcoded environment URL | −4 |

Each leaderboard row shows the single highest-value thing that team could do
next. Advice every team shares is lifted into one line above the table.

Views: `?tv=1` rotates activity and leaderboard every 40s; `?tv=1&view=board`
or `&view=activity` pins one.
