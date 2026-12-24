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

### The pencils-down chime

Add `?sound=1` for one chime when the countdown reaches zero:

    https://egovernments.github.io/hcm-hackathon/?tv=1&sound=1

**Click the page once after opening it.** Browsers refuse to play audio until
a page has been interacted with, and a board left running on a TV has had no
interaction. The status line says which state it is in — `click to arm`, then
`armed`. Press **Shift+T** to hear it once and check the room before it
matters.

It is the only sound on the board, and that is deliberate. Ranks moved in
sixteen of the last seventeen half-hour windows, four teams at a time, and the
page re-reads its data every minute — a chime on rank change would fire every
few minutes all night at people who are trying to concentrate. A chime on a
red flag would be worse: every flag this board has raised so far turned out to
be a false positive, and it would have announced each one to the room.

Nothing sounds without `?sound=1`, and opening the board after the event has
already finished stays silent: the chime marks the crossing, not the state.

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

### Check your own branch before you push

```bash
python3 hackathon/tools/selfcheck.py            # your branch vs main
python3 hackathon/tools/selfcheck.py --all      # every finding, not the first 12
```

It runs the leaderboard's rubric over your diff and prints the file and line
number next to each finding, so you can see a flag coming instead of reading it
off a wall display. It imports its patterns from `scripts/score_teams.py`
rather than keeping a second copy, so it cannot drift from what the board does.

This matters most for personal data. No off-the-shelf scanner looks for Aadhaar
numbers or Indian mobile numbers; those patterns exist only in the scorer. Until
now there was no way to check your branch against them.

**It fixes nothing and changes nothing.** It reads your diff and reports. What
you do about it is the part being scored.

Two things it cannot see, because they live on GitHub rather than in your
checkout: your CI runs (Builds, 15) and whether you have opened a pull request
(3 of Hygiene). It also cannot tell whether your scanning workflow has gone
green, so when you declare a scanner it reports the second half of Security as
unknown rather than as a gap. Those show as `?` and are listed as "only visible
to the board".

`--strict` exits non-zero when it finds a credential or personal data, if you
want to wire it into a hook of your own. Nobody will install one for you.

| Area | Points | Measured |
|---|---|---|
| Code quality | 10 | tests alongside code. Assertion counts are published next to the file count so a suite's substance is visible, but are not scored — see below. Lint is not part of this area: it was never scored, and carrying a weight for it advertised ten points nobody could win |
| Builds | 20 | share of the team's own CI runs that pass. **Counted only when it helps you**: adopting CI can never lower your score |
| Security & privacy | 20 | **10** for being clean — credentials are checked by **trivy**, run over the lines you added; personal data by pattern, because no scanner looks for Aadhaar or Indian mobile numbers. **10** for evidence you actually check: a dependency or secret scan running in CI (gitleaks, osv-scanner, pip-audit, trivy, semgrep…), or a written privacy note |
| Reusability | 15 | a real call or import against an HCM/DIGIT service in your own code — a path containing "hcm" is not integration; settings externalised; no hardcoded environment URLs |
| Commit quality | 10 | structured messages, focused commits, issue references |
| Hygiene | 10 | no build output or huge files committed, work goes through a PR |
| Steady progress | 15 | **10** for work spread across the event rather than one burst, measured in three-hour blocks from your first commit. **5** for how much of the team was in it: the share of your listed members who have committed, counted across every branch your team works on, not only the one named after you |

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

**Scores are points earned out of 100, not a percentage of what happens to be
measurable.** Rescaling put teams on different denominators — 89 out of 90 and
68 out of 75 both displayed in the nineties — so the numbers were not
comparable, and a quarter of the rubric going unmeasured still read as near
perfect. Points that cannot be earned yet are simply not earned; nothing is
deducted, so adopting CI remains purely additive.

**All 100 points are earnable.** Code quality carried a weight of 20 while
only ever awarding 10: the lint half was never scored for anyone, so the
board advertised ten points nobody could win and every team read ten short of
a ceiling it could actually reach. The weight now matches what is measured,
and the ten move to the two areas that were not saturated, builds and steady
progress.

**Scaling those two did not spread the field, it compressed it.** Four teams
now share the top score where one led before, because the teams at the top
were already at or near full marks in both. It is recorded here because the
change was made deliberately and with that outcome known: the rubric is
honest about its ceiling, and the ranking it produces at the top is for
judges to break.

**Participation counts people, not commits.** Coverage alone could not tell
one person working through the night from six people pacing themselves: one
team covered twelve of thirteen blocks with a single member of four doing
every commit, and outscored teams of seven. The denominator is everyone
listed on the team, so leaving a `github: null` in place costs you -- filling
it in is the fix, and it is your entry to edit.

**Every branch your team works on counts, not only the scored one.** A member
with 170 commits on a second branch had been recorded as having done nothing.
Identity is matched on the commit author name, the email local part, and the
login inside a GitHub noreply address; checked against GitHub's own
`author.login` for all nine teams, it agrees on every one.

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
