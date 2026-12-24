#!/usr/bin/env python3
"""Quality leaderboard for the Health Campaigns Effectiveness Hackathon.

Scores a team's OWN work, which here means the diff between main and the
team's branch. Every team shares one repository containing the whole HCM
snapshot, so anything measured over the full tree would score the eGov
codebase, identically, for all nine teams.

Writes docs/scores.json. Judges decide; this is an input, not a result.
"""
import json, os, re, shutil, subprocess, sys, tempfile, urllib.request
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HACK, DOCS = ROOT / "hackathon", ROOT / "docs"
REPO = os.environ.get("PULSE_REPO", "egovernments/hcm-hackathon")
BASE = "main"
# Agreed rubric, 22 Dec 2026.
# The fourth field is the bar caption on the leaderboard. It ships inside
# scores.json so the dashboard never keeps its own copy of these keys — an
# earlier version did, and six of the seven bars silently rendered empty
# after the rubric changed under it.
AREAS = [("code_quality", 20, "code quality", "quality"),
         ("builds", 15, "builds", "ci"),
         ("security", 20, "security & privacy", "security"),
         ("reusability", 15, "reusability", "reuse"),
         ("commit_quality", 10, "commit quality", "commits"),
         ("hygiene", 10, "hygiene", "hygiene"),
         ("progress", 10, "steady progress", "pace"),
         ("delivery", 5, "delivery evidence", "demo")]
MIN_COMMITS = 5          # agreed bar: "5 commits + 1 build"
# Rank movement. The cron runs every five minutes, so comparing against the
# previous run would make arrows flicker on and off all day; six hours is long
# enough that an arrow means something happened.
PAGES = "https://egovernments.github.io/hcm-hackathon/scores.json"
HIST_BUCKET_MIN = 30     # at most one history entry per half hour
HIST_WINDOW_H = 24       # how much history to carry forward
LOOKBACK_H = 6           # arrows compare against roughly this far back
MIN_LOOKBACK_MIN = 45    # below this there is too little history to claim movement
# Kickoff, 10:00 IST on 22 Dec. Steady progress is measured against this.
START = datetime(2026, 12, 22, 4, 30, tzinfo=timezone.utc)
REQUIRE_BUILD = False    # see README: would bar every team until CI exists
BOTS = {"dependabot[bot]", "github-actions[bot]", "renovate[bot]"}
# Our own dashboard workflows run on every branch and must never be mistaken
# for a team's build.
OURS = {"Pulse dashboard", "Pulse trigger", "pages-build-deployment"}

# Paths that are dependency or build output rather than authored work.
JUNK = re.compile(r"(^|/)(node_modules|dist|build|target|\.dart_tool|venv|__pycache__|"
                  r"\.next|coverage)/")
LOCKFILE = re.compile(r"(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|"
                      r"Podfile\.lock|pubspec\.lock)$")
TEST = re.compile(r"(^|/)(test|tests|__tests__|spec)/|[._-](test|spec)\.[a-z]+$|"
                  r"Test[A-Z]\w*\.java$|\w+Test\.java$", re.I)
DOC = re.compile(r"(readme|\.md$|openapi|swagger|\.ya?ml$)", re.I)
# A file named like a test that asserts nothing is not a test. Counting
# filenames gave one team full marks for 23 test files holding 48 assertions
# between them, 14 of them empty, while a team with 504 assertions scored half.
ASSERT = re.compile(r"\b(assert\w*|expect|should)\s*[\(.]|@Test\b|"
                    r"\.(toBe|toEqual|toHaveBeenCalled|toMatch|toThrow)\s*\(", re.I)

# Credentials. Deliberately narrow: a false accusation on a wall display is
# worse than a missed one, and judges review every flag.
SECRETS = [
    ("AWS access key",   re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("private key",      re.compile(r"-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY")),
    ("GitHub token",     re.compile(r"\b(ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}")),
    ("Slack token",      re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}")),
    ("Google API key",   re.compile(r"\bAIza[0-9A-Za-z_\-]{35}\b")),
    ("Azure/JWT token",  re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\."
                                    r"[A-Za-z0-9_-]{10,}\b")),
]
# This is a health campaign system: beneficiary data must be synthetic.
PII = [
    # Hyphens are excluded as separators and as neighbours: with them in, the
    # pattern matched UUID segments in SQL seed data (0000-0000-4000-8000-...)
    # and reported them as identity numbers.
    # A real Aadhaar never begins with 0 or 1, and no real one is a single
    # repeated digit. Without those two rules the pattern read the padding id
    # in ("/api/runs/000000000000", None, "national", 404) as a citizen's
    # number and cost that team ten points.
    # "+" is excluded as a neighbour too: "+91" followed by any ten-digit
    # number is twelve digits beginning 9,1, which is exactly the shape this
    # looks for. It read the all-zero placeholder in +910000000000 as a
    # citizen's number, flagged two of Dastak's test files on the wall
    # display and cost them ten points. A real mobile behind a country code
    # is still caught -- by the mobile pattern below, which is what it is for.
    ("Aadhaar-like 12-digit id",
     re.compile(r"(?<![\w.+-])(?!(\d)\1{11})[2-9]\d{3}\s?\d{4}\s?\d{4}(?![\w.-])")),
    # The dot matters: the old boundary allowed a match to start straight
    # after a decimal point, so the OKLab coefficient 0.6806995451 in a colour
    # utility was reported as somebody's mobile number.
    # Same repeated-digit rule the Aadhaar pattern already applies: no real
    # mobile is one digit ten times. Without it, the placeholder in a test
    # error message, "Asha Devi 9999999999", was reported as a beneficiary's
    # number. A real mobile in a test file still flags, which is correct --
    # this excludes values that cannot be real, not files that look like tests.
    ("Indian mobile number",
     re.compile(r"(?<![\w.-])(\+91[ -]?)?(?!(\d)\2{9})[6-9]\d{9}(?![\w.-])")),
    # Needs a plausible local part and domain. The looser version flagged
    # placeholders like x@y.org sitting in test fixtures.
    ("real-looking email",       re.compile(r"[\w.+-]{3,}@(?!example|test|sample|dummy|"
                                            r"localhost|foo|bar)[\w-]{3,}\.[a-z]{2,}")),
]
PII_SAFE = re.compile(r"(?i)(example|sample|dummy|fake|mock|test|fixture|placeholder|lorem)")

# Delivery evidence: can a judge open the thing, or only read about it?
# Added on the final day because the other six areas had saturated -- five of
# the seven bars were full for every team and the field sat inside eight
# points. This is additive, so it can only raise a score, and every input is
# something a judge would go looking for regardless.
SUBMISSION = re.compile(r"(?i)(^|/)(submission|demo)[^/]*\.md$")
DEPLOYED = re.compile(r"(?i)https?://[\w.-]*(hack\.digit|azmk8s|\.org\.in|"
                      r"herokuapp|vercel|netlify|onrender|github\.io)")
WALKTHROUGH = re.compile(r"(?i)(youtu\.be|youtube\.com|loom\.com|"
                         r"drive\.google\.com/file|\.mp4)")
SCREENS = re.compile(r"(?i)(^|/)(screens?|screenshots?|mock)/.*\.(png|jpe?g|gif)$")

# Platform fit: is the work wired into HCM/DIGIT, and is it configurable?
PLATFORM = re.compile(r"(?i)(egov|digit|health-?campaign|hcm|mdms|project-?factory|"
                      r"individual|household|boundary|campaign-?manager)")
HARDCODED = re.compile(r"https?://(?!localhost|127\.0\.0\.1|example)[\w.-]+"
                       r"(egov|digit|azmk8s|amazonaws)[\w./-]*")
# RFC 2606 and RFC 6761 reserve these names for documentation. A URL inside
# one is a placeholder by definition, never an environment someone can reach.
RESERVED = re.compile(r"(?i)(example\.(com|org|net)|\.(example|invalid|test|localhost)(?![\w.-]))")
# A filename containing "hcm" is not integration. Look for an actual call
# or import against the platform in the code the team added.
CALLS = re.compile(r"(?i)(/(egov|digit|health|hcm)[\w/-]*/(v1|v2|_search|_create|"
                   r"_update|_upsert)|import .*(egov|digit)|from .*(egov|digit)|"
                   r"mdms|boundary-service|project-factory|individual/v1|"
                   r"household/v1)")


def git(*args, cwd=ROOT):
    r = subprocess.run(["git", *args], capture_output=True, text=True, cwd=cwd, timeout=240)
    return r.stdout if r.returncode == 0 else None


def git_files(slug):
    """The team's changed files, from local git rather than the compare API.

    GitHub's compare endpoint returns at most 300 files. Two teams are past
    that: Exception Handlers at 443 and Null Junction at 631, so a third and a
    half of their work respectively was invisible to every area of the rubric,
    not only to the secret scan. Local git has no such ceiling.
    """
    names = git("diff", "--name-only", "--diff-filter=d", f"{BASE}...origin/{slug}")
    if names is None:
        return None
    stat = git("diff", "--numstat", "--diff-filter=d", f"{BASE}...origin/{slug}") or ""
    counts = {}
    for line in stat.splitlines():
        parts = line.split("\t")          # additions, deletions, path (path may hold tabs)
        if len(parts) < 3:
            continue
        a, d = parts[0], parts[1]
        counts["\t".join(parts[2:])] = (int(a) if a.isdigit() else 0,
                                        int(d) if d.isdigit() else 0)
    out = []
    for fn in names.splitlines():
        if not fn:
            continue
        patch = git("diff", "--unified=0", f"{BASE}...origin/{slug}", "--", fn) or ""
        a, d = counts.get(fn, (0, 0))
        out.append({"filename": fn, "additions": a, "deletions": d, "patch": patch})
    return out


def git_commits(slug):
    """The team's commits, from local git rather than the compare API.

    The compare endpoint caps its commits array at 250, the same way it caps
    files at 300. Four teams are past it -- UnifyHack at 539, Unknown at 404,
    Dastak at 305, The Daily Dozen at 253 -- and the window it returns is the
    most recent 250, so the earliest commit the scorer could see was already
    partway through the event.

    Steady progress suffered most. It measures the blocks between a team's
    FIRST commit and now, and a truncated list moves that first commit
    forward: UnifyHack scored a perfect 10/10 for "4 of 4 blocks" while
    actually having committed across 16. Commit quality was reading messages
    from the last 250 only, and added-lines-per-commit divided by 250 rather
    than by 539, inflating the average more than twofold.

    Returns the shape the API returns, so nothing downstream changes.
    """
    raw = git("log", "--format=%H%x1f%aI%x1f%an%x1f%B%x1e", f"{BASE}..origin/{slug}")
    if raw is None:
        return None
    out = []
    for rec in raw.split("\x1e"):
        rec = rec.strip("\n")
        if not rec:
            continue
        parts = rec.split("\x1f")
        if len(parts) < 4:
            continue
        sha, when, who, msg = parts[0], parts[1], parts[2], "\x1f".join(parts[3:])
        try:
            utc = datetime.fromisoformat(when).astimezone(timezone.utc)
        except ValueError:
            continue
        out.append({"sha": sha,
                    "commit": {"message": msg.strip(),
                               "author": {"date": utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                                          "name": who}},
                    # git records no GitHub login. The bot accounts commit
                    # under names carrying the same marker, so the name is
                    # enough to filter them -- selfcheck.py does the same.
                    "author": {"login": who}})
    return out


NOREPLY = re.compile(r"\d+\+([^@]+)@users\.noreply\.github\.com$")


def team_branches(slug):
    """Every branch this team works on, not only the one named after them.

    Anish Sharma has 170 commits on the-outliers-campaign-calendar and none
    on the-outliers. Counting participation from the scored branch alone
    would have recorded him as having done nothing. Hygiene already matches
    a team's pull requests with the same prefix rule.
    """
    out = git("branch", "-r", "--format=%(refname:short)") or ""
    names = [b.strip() for b in out.splitlines() if b.strip() and "HEAD" not in b]
    return [b for b in names
            if b in (f"origin/{slug}",) or b.startswith(f"origin/{slug}-")
            or b.startswith(f"origin/team/{slug}/")]


def committer_ids(slug):
    """Every identity that has committed on any of the team's branches.

    git records no GitHub login, so this collects the three things that do
    identify a person here -- the author name, the email local part, and the
    login embedded in a GitHub noreply address -- and matches those against
    the handles in teams.yml. Checked against the API's own author.login for
    all nine teams: same answer on every one, and without 280 paginated
    branch queries, which took nine minutes.
    """
    ids = set()
    for br in team_branches(slug):
        raw = git("log", "--format=%an%x1f%ae", f"{BASE}..{br}") or ""
        for line in raw.splitlines():
            if "\x1f" not in line:
                continue
            name, email = line.split("\x1f", 1)
            email = email.strip().lower()
            ids.add(name.strip().lower())
            ids.add(email.split("@")[0])
            m = NOREPLY.match(email)
            if m:
                ids.add(m.group(1))
    return ids


def trivy_secrets(slug, authored):
    """Real secret scan over the lines this team added.

    Replaces a hand-written regex that a CTO would reasonably challenge. Only
    added lines are written out, so a team is never charged for a credential
    that was already in the eGov snapshot they inherited.

    Misconfiguration findings are deliberately NOT scored. Trivy raises five
    CRITICALs on The Daily Dozen's Dockerfile.template, a file whose whole
    purpose is to keep secrets out of the image -- scoring raw severity would
    punish the most careful handling of secrets in the event.
    """
    if not shutil.which("trivy"):
        return None
    tmp = tempfile.mkdtemp(prefix=f"scan-{slug}-")
    try:
        wrote = 0
        for f in authored:
            lines = added_lines(f.get("patch"))
            if not lines:
                continue
            dest = Path(tmp) / f["filename"]
            try:
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text("\n".join(lines), errors="ignore")
                wrote += 1
            except (OSError, ValueError):
                continue
        if not wrote:
            return []
        # --offline-scan matters more than it looks. Without it trivy resolves
        # parent POMs from Maven Central, and on a shared CI runner that is
        # rate-limited (Retry-After: 1800), which aborted the whole scan for
        # both Java teams and silently dropped them onto the regex. Secret
        # scanning needs no network at all.
        r = subprocess.run(["trivy", "fs", "--scanners", "secret", "--format", "json",
                            "--quiet", "--no-progress", "--skip-version-check",
                            "--offline-scan", tmp],
                           capture_output=True, text=True, timeout=600)
        # A non-zero exit with parseable output still carries real findings --
        # trivy returns non-zero for per-file read errors. Only give up when
        # there is nothing to read, and say why: a silent fallback here let
        # one team's score rise when the scan had actually failed.
        if not (r.stdout or "").strip():
            print(f"  {slug}: trivy produced no output (rc={r.returncode}) "
                  f"{(r.stderr or '').strip()[-300:]}")
            return None
        found = []
        for res in (json.loads(r.stdout).get("Results") or []):
            for sec in (res.get("Secrets") or []):
                found.append({"kind": "secret", "what": sec.get("Title") or sec.get("RuleID"),
                              "file": res.get("Target", "").replace(tmp + "/", ""),
                              "severity": sec.get("Severity")})
        return found
    except (subprocess.TimeoutExpired, json.JSONDecodeError, OSError) as e:
        print(f"  {slug}: trivy scan failed ({type(e).__name__}: {str(e)[:160]})")
        return None
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def published_board():
    """The board as currently deployed.

    The workflow has contents:read, so it cannot commit state back to the
    repo. The published file is therefore where rank history lives between
    runs: each run reads it, appends a snapshot, and republishes. A failure
    here costs the arrows until history rebuilds, nothing more.
    """
    try:
        with urllib.request.urlopen(PAGES, timeout=20) as r:
            return json.loads(r.read())
    except Exception as e:
        print(f"  no published board to compare against ({e})")
        return {}


def rank_movement(ranked, now):
    """Carry rank history forward and return (history, anchor) for this run."""
    def when(h):
        return datetime.fromisoformat(h["at"])

    bucket = now.replace(minute=now.minute - now.minute % HIST_BUCKET_MIN,
                         second=0, microsecond=0).isoformat(timespec="seconds")
    hist = []
    for h in published_board().get("history", []):
        try:
            if isinstance(h.get("ranks"), dict) and h["at"] != bucket \
               and (now - when(h)).total_seconds() < HIST_WINDOW_H * 3600:
                hist.append(h)
        except (AttributeError, TypeError, ValueError):
            continue
    hist.sort(key=lambda h: h["at"])
    hist.append({"at": bucket, "ranks": {t["slug"]: t["rank"] for t in ranked}})

    past = [h for h in hist[:-1] if when(h) <= now - timedelta(hours=LOOKBACK_H)]
    anchor = past[-1] if past else (hist[0] if len(hist) > 1 else None)
    if anchor and (now - when(anchor)).total_seconds() < MIN_LOOKBACK_MIN * 60:
        anchor = None

    for t in ranked:
        was = (anchor or {}).get("ranks", {}).get(t["slug"])
        # Positive means the team climbed: rank 5 to rank 2 is +3.
        t["delta"] = was - t["rank"] if was else 0
        t["was_rank"] = was if t["delta"] else None
    return hist, anchor


def gh(path, default=None):
    r = subprocess.run(["gh", "api", path], capture_output=True, text=True, timeout=180)
    if r.returncode != 0:
        return default
    try:
        return json.loads(r.stdout) if r.stdout.strip() else default
    except json.JSONDecodeError:
        return default


_PULLS = []


def all_pulls():
    """Every pull request, not just the most recent hundred.

    The call was un-paginated, so it returned the newest 100 of 163. A team
    whose only PR was opened early dropped out of that window and silently
    lost the three hygiene points for having opened one -- Six PM Sharp, whose
    PR is #63. The window shrank as other teams opened PRs, so the check
    penalised opening a pull request promptly, which is the opposite of what
    it is there to encourage.
    """
    global _PULLS
    if _PULLS:
        return _PULLS
    page = 1
    while page <= 10:                     # 1,000 PRs is far past anything real
        batch = gh(f"repos/{REPO}/pulls?state=all&per_page=100&page={page}", [])
        if not batch:
            break
        _PULLS += batch
        if len(batch) < 100:
            break
        page += 1
    return _PULLS


def added_lines(patch):
    return [l[1:] for l in (patch or "").splitlines()
            if l.startswith("+") and not l.startswith("+++")]


def score_team(slug, name, usecase, members=()):
    cmp = gh(f"repos/{REPO}/compare/{BASE}...{slug}")
    if cmp is None:
        return None
    # Both lists come from git, which has neither the 250-commit nor the
    # 300-file ceiling the compare API imposes.
    raw_commits = git_commits(slug)
    if raw_commits is None:
        raw_commits = cmp.get("commits") or []
        print(f"  {slug}: no local branch, falling back to the API's "
              f"250-commit window")
    commits = [c for c in raw_commits
               if ((c.get("author") or {}).get("login") or "") not in BOTS
               and not ((c.get("author") or {}).get("login") or "").endswith("[bot]")]
    files = git_files(slug)
    if files is None:
        files = cmp.get("files") or []
        print(f"  {slug}: no local branch, falling back to the API's 300-file window")

    authored = [f for f in files
                if not JUNK.search(f["filename"]) and not LOCKFILE.search(f["filename"])]
    junk = [f for f in files if JUNK.search(f["filename"])]
    big = [f for f in files if (f.get("additions", 0) + f.get("deletions", 0)) > 20000]
    adds = sum(f.get("additions", 0) for f in authored)

    # ---- red flags: scan only lines this team added -------------------
    # Credentials come from trivy where it is installed. PII stays on the
    # regex either way: no scanner looks for Aadhaar numbers or Indian mobile
    # numbers, and beneficiary data in a health campaign system must be
    # synthetic. If trivy is missing we fall back to the old regex rather than
    # award everyone a clean sheet by default.
    scanned = trivy_secrets(slug, authored)
    flags = list(scanned) if scanned is not None else []
    for f in authored:
        for line in added_lines(f.get("patch")):
            if scanned is None:
                for label, rx in SECRETS:
                    if rx.search(line):
                        flags.append({"kind": "secret", "what": label,
                                      "file": f["filename"]})
                        break
            if not PII_SAFE.search(line) and not DOC.search(f["filename"]):
                for label, rx in PII:
                    if rx.search(line):
                        flags.append({"kind": "pii", "what": label, "file": f["filename"]})
                        break
    seen, uniq = set(), []
    for fl in flags:
        k = (fl["kind"], fl["what"], fl["file"])
        if k not in seen:
            seen.add(k); uniq.append(fl)
    flags = uniq[:6]

    if not authored or not commits:
        return {"slug": slug, "name": name, "usecase": usecase, "ranked": False,
                "total": None, "areas": {}, "flags": [],
                "stats": {"commits": len(commits), "files": 0, "added": 0},
                "why_unranked": "no code pushed yet"}

    areas, tips = {}, []

    def area(key, pts, score, note, counted=True):
        areas[key] = {"max": pts if counted else 0, "score": score if counted else 0,
                      "note": note}

    src   = [f for f in authored if not TEST.search(f["filename"])
                                 and not DOC.search(f["filename"])]
    tests = [f for f in authored if TEST.search(f["filename"])]
    body  = "\n".join("\n".join(added_lines(f.get("patch"))) for f in authored[:80])
    paths = " ".join(f["filename"] for f in authored)

    # 1. Code quality 20 — tests, and lint per 1,000 lines once a linter runs
    # Assertions are counted and published but deliberately not scored. Scoring
    # them meant deciding which files are tests, and by name alone that keeps
    # being wrong: conftest.py, __init__.py, seed.sql, a 112-line fakes module
    # and a .gitignore all sit under tests/ and assert nothing by design.
    # Penalising those punishes teams for structuring a suite well.
    asserts = sum(len(ASSERT.findall(l))
                  for f in tests for l in added_lines(f.get("patch")))
    t_pts = min(10, round(10 * len(tests) / max(1, len(src)) * 3)) if src else 0
    if t_pts < 10:
        tips.append(("Add tests next to your code", 10 - t_pts))
    # The lint half needs a linter to actually run and report issues per 1,000
    # lines. Awarding 10 points for the presence of a config file measured
    # whether a file existed, not whether the code was clean, and handed a team
    # with one test file more than a team with thirteen.
    areas["code_quality"] = {"max": 10, "score": t_pts,
                             "note": f"{len(tests)} test files, {asserts} assertions "
                                     f"({len(tests)}:{len(src)} test-to-source); "
                                     f"lint not scored yet",
                             "tests": len(tests), "assertions": asserts}

    # 2. Builds 15 — share of the team's own CI runs that pass
    wr = gh(f"repos/{REPO}/actions/runs?branch={slug}&per_page=20", {}) or {}
    team_runs = [r for r in (wr.get("workflow_runs") or []) if r.get("name") not in OURS][:10]
    if team_runs:
        ok = sum(1 for r in team_runs if r.get("conclusion") == "success")
        area("builds", 15, round(15 * ok / len(team_runs)), f"{ok}/{len(team_runs)} green")
    else:
        area("builds", 15, 0, "no CI yet — not counted", counted=False)
        tips.append(("Add a CI workflow that builds and tests", 15))

    # 3. Security & privacy 20 — half for being clean, half for evidence that
    #    the team actually checks. Previously this started at 20 and only
    #    deducted, so all nine teams held a fifth of the rubric for free.
    sec, sn = 0, []
    if not flags:
        sec += 10
    else:
        sn.append(f"{len(flags)} credential/personal-data findings")
        tips.append(("Remove committed credentials or real personal data", 10))

    scan_words = re.compile(r"(?i)(osv-scanner|npm audit|pip-audit|safety|snyk|trivy|"
                            r"gitleaks|detect-secrets|semgrep|bandit|dependency-check|"
                            r"owasp)")
    wf = [f for f in authored if "/.github/workflows/" in f["filename"]
                              or f["filename"].startswith(".github/workflows/")]
    # Naming a scanner in a workflow file is not running one. The credit now
    # needs the team's own CI to have gone green at least once, so a TODO
    # comment mentioning gitleaks cannot score the same as a scan that runs.
    # A written privacy note still stands on its own -- it needs no CI.
    declared = any(scan_words.search("\n".join(added_lines(f.get("patch")))) for f in wf)
    green = any(r.get("conclusion") == "success" for r in team_runs)
    note = any(re.search(r"(?i)(security|privacy|threat)", f["filename"])
               and DOC.search(f["filename"]) for f in authored)
    scans = (declared and green) or note
    if scans:
        sec += 10
        sn.append("privacy note" if note and not (declared and green)
                  else "runs a dependency or secret scan")
    elif declared:
        sn.append("declares a scan but its workflow has not gone green yet")
        tips.append(("Get your scanning workflow passing in CI", 10))
    else:
        sn.append("no dependency or secret scan yet")
        tips.append(("Run a dependency or secret scan in CI (gitleaks, "
                     "osv-scanner, pip-audit)", 10))
    area("security", 20, sec, "; ".join(sn))

    # 4. Reusability 15 — built on the platform, configurable, documented
    reu, rn = 0, []
    if CALLS.search(body):
        reu += 6
    else:
        rn.append("no call to an HCM/DIGIT service found")
        tips.append(("Call an existing HCM/DIGIT service instead of rebuilding it", 6))
    if any(re.search(r"(?i)(application\.(properties|ya?ml)|\.env|mdms|config)",
                     f["filename"]) for f in authored): reu += 5
    else:
        rn.append("settings not externalised")
        tips.append(("Move settings into config or env, not hardcoded", 5))
    # Documentation is not configuration. Every hit this check produced in the
    # event was a false positive: eight URLs in Markdown deployment notes, two
    # in NOTES.md, and one placeholder in a .env.example. It was charging 4
    # points to the three teams that documented their setup most carefully,
    # and nothing to anyone with a real hardcoded URL, because there were none.
    hc = []
    for f in authored[:80]:
        if DOC.search(f["filename"]):
            continue
        for line in added_lines(f.get("patch")):
            hc += [m.group(0) for m in HARDCODED.finditer(line)
                   if not RESERVED.search(m.group(0))]
    if not hc: reu += 4
    else:
        rn.append(f"{len(hc)} hardcoded environment URLs")
        tips.append((f"Replace {len(hc)} hardcoded environment URLs", 4))
    area("reusability", 15, reu, "; ".join(rn) or "reusable")

    # 5. Commit quality 10 — structured, focused, with issue references
    good = sum(1 for c in commits
               if re.match(r"^(feat|fix|docs|chore|refactor|test|build|ci|perf)(\(.+\))?!?:",
                           c["commit"]["message"].split("\n")[0])
               or (len(c["commit"]["message"].split("\n")[0]) >= 20
                   and c["commit"]["message"].split("\n")[0].lower()
                       not in ("fix", "update", "changes", "wip")))
    refs = sum(1 for c in commits if re.search(r"#\d+", c["commit"]["message"]))
    avg = adds / len(commits) if commits else 0
    cq = round(6 * good / len(commits)) if commits else 0
    cq += 2 if 0 < avg <= 400 else 1 if avg <= 1200 else 0
    cq += 2 if refs else 0
    if cq < 10:
        tips.append(("Write clear commit messages and reference issues", 10 - cq))
    area("commit_quality", 10, min(10, cq),
         f"{good}/{len(commits)} clear, {refs} reference an issue")

    # 6. Hygiene 10
    hy, hn = 0, []
    if not junk: hy += 4
    else:
        hn.append(f"{len(junk)} dependency/build files committed")
        tips.append((f"Stop committing build output ({len(junk)} files)", 4))
    if not big: hy += 3
    else:
        hn.append(f"{len(big)} very large files")
        tips.append((f"Remove {len(big)} very large committed files", 3))
    allprs = all_pulls()
    prs = [x for x in allprs if (x.get("head") or {}).get("ref", "").startswith(slug)]
    if prs: hy += 3
    else:
        hn.append("no pull request")
        tips.append(("Open a pull request — no approval needed", 3))
    area("hygiene", 10, hy, "; ".join(hn) or "clean")

    # 7. Steady progress 10 — share of the elapsed event, in three-hour
    #    blocks, in which the team committed. Measured from the team's FIRST
    #    commit so a late start is not punished twice. The earlier version
    #    compared a team's active hours against its own span, which awarded
    #    full marks to anyone active in three distinct hours: 29 commits in
    #    one hour plus two taps later scored the same as working throughout.
    def block_of(iso):
        dt = datetime.strptime(iso, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        return int((dt - START).total_seconds() // 3600 // 3)

    now = datetime.now(timezone.utc)
    stamps = sorted(c["commit"]["author"]["date"] for c in commits)
    first_b = block_of(stamps[0])
    now_b = int((now - START).total_seconds() // 3600 // 3)
    available = max(1, now_b - first_b + 1)
    active = len({block_of(t) for t in stamps})
    # Seven points for keeping the work going, three for how much of the team
    # was in it. Coverage alone could not tell one person working through the
    # night from six people pacing themselves: Null Junction covered twelve of
    # thirteen blocks and scored above teams of seven, with one member of four
    # doing every commit.
    #
    # The denominator is everyone listed, not everyone with a handle. Using
    # only the handles would turn an unfilled "github: null" into a perfect
    # participation score -- Dastak would have gone to 1 of 1 -- which is
    # backwards. Filling the handle in is the fix, and teams.yml already says
    # it is the team's job.
    ids = committer_ids(slug)
    took_part, listed = None, len(members)
    if listed:
        took_part = 0
        for m in members:
            g = m.get("github")
            g = (g if isinstance(g, list) else [g]) if g else []
            cand = {str(x).lower() for x in g}
            cand |= {m["name"].lower(), m["name"].lower().replace(" ", ".")}
            if cand & ids:
                took_part += 1

    cover = 7 * active / available
    if took_part is None:
        # No login data: score coverage over the full ten rather than charge
        # a team three points for an API that did not answer.
        pr_pts = min(10, round(10 * active / available))
        pnote = "participation not measured"
    else:
        pr_pts = min(10, round(cover + 3 * took_part / listed))
        pnote = f"{took_part} of {listed} members committed"
        if took_part < listed:
            tips.append(("Get everyone on the team committing", 
                         min(3, listed - took_part)))
    if active < available:
        tips.append(("Keep committing through the event, not in one burst",
                     max(1, round(7 * (available - active) / available))))
    area("progress", 10, pr_pts,
         f"active in {active} of {available} three-hour blocks since you "
         f"started; {pnote}")
    areas["progress"]["blocks"] = [active, available]
    if took_part is not None:
        areas["progress"]["members"] = [took_part, listed]

    # 8. Delivery evidence 5 — what a judge can open, not what they must take
    #    on trust. Two for a written submission, two for somewhere it runs,
    #    one for a walkthrough or screenshots.
    dl, dn = 0, []
    md = "\n".join("\n".join(added_lines(f.get("patch")))
                   for f in authored if f["filename"].endswith(".md"))
    if any(SUBMISSION.search(f["filename"]) for f in authored):
        dl += 2
    else:
        dn.append("no submission or demo document")
        tips.append(("Write a SUBMISSION.md a judge can read in two minutes", 2))
    if DEPLOYED.search(md):
        dl += 2
    else:
        dn.append("no deployed address")
        tips.append(("Put the address it runs at in your README", 2))
    if WALKTHROUGH.search(md) or any(SCREENS.search(f["filename"]) for f in authored):
        dl += 1
    else:
        dn.append("no walkthrough or screenshots")
        tips.append(("Add screenshots or a short walkthrough", 1))
    area("delivery", 5, dl, "; ".join(dn) or "submission, address and a walkthrough")

    # Points earned out of the full 100, NOT rescaled to what each team
    # happens to have measurable. Rescaling put teams on different
    # denominators -- 89/90 and 68/75 both displayed as "99" and "91" -- so
    # the numbers were not comparable between teams, and a quarter of the
    # rubric going unmeasured still read as near perfect.
    #
    # Unearnable points are simply not earned. Nothing is deducted, so
    # adopting CI is purely additive and can still only help.
    total = sum(a["score"] for a in areas.values())
    attainable = sum(a["max"] for a in areas.values())
    counted = sum(1 for a in areas.values() if a["max"])

    ranked = len(commits) >= MIN_COMMITS and adds > 0 \
             and (bool(team_runs) or not REQUIRE_BUILD)
    return {
        "slug": slug, "name": name, "usecase": usecase,
        "ranked": ranked, "total": total if ranked else None,
        "areas": areas, "flags": flags,
        "counted_areas": counted, "total_areas": len(AREAS),
        "attainable": attainable, "rubric_max": sum(w for _, w, _, _ in AREAS),
        "next": [{"do": d, "worth": w}
                 for d, w in sorted(tips, key=lambda x: -x[1])[:3] if w > 0],
        "stats": {"commits": len(commits), "files": len(authored), "added": adds},
        "scan": "trivy" if scanned is not None else "regex fallback",
        "why_unranked": None if ranked else
            f"needs {MIN_COMMITS} commits with code ({len(commits)} so far)",
    }


def main():
    import yaml          # only main() needs it; see selfcheck.py
    teams = yaml.safe_load((HACK / "teams.yml").read_text())
    # The board shows which use case a team claimed, and judges need its name
    # rather than its id. Carrying the name here keeps the dashboard from
    # holding a second copy of usecases.yml that would drift from this one.
    cases = {u["id"]: u["name"]
             for u in yaml.safe_load((HACK / "usecases.yml").read_text())}
    out = []
    for t in teams:
        r = score_team(t["slug"], t["name"], t.get("usecase"), t.get("members") or [])
        if r:
            r["usecase_name"] = cases.get(r.get("usecase"))
            out.append(r)
            print(f"  {t['name']:<20} "
                  f"{('#' + str(r['total'])) if r['ranked'] else 'unranked':>9}  "
                  f"flags={len(r['flags'])}")
    ranked = sorted([t for t in out if t["ranked"]], key=lambda x: -x["total"])
    for i, t in enumerate(ranked, 1):
        t["rank"] = i
    now = datetime.now(timezone.utc)
    hist, anchor = rank_movement(ranked, now)
    moved = sum(1 for t in ranked if t["delta"])
    print(f"  rank movement: {moved} team(s) moved"
          + (f" since {anchor['at']}" if anchor else " — not enough history yet"))
    DOCS.mkdir(exist_ok=True)
    (DOCS / "scores.json").write_text(json.dumps({
        "generated": now.isoformat(timespec="seconds"),
        "repo": REPO, "base": BASE, "min_commits": MIN_COMMITS,
        "movement_since": anchor["at"] if anchor else None,
        "history": hist,
        "rubric": [{"key": k, "label": short, "max": w} for k, w, _, short in AREAS],
        "teams": out,
    }, separators=(",", ":")))
    print(f"  wrote docs/scores.json — {len(ranked)} ranked, {len(out)-len(ranked)} unranked")


if __name__ == "__main__":
    main()
