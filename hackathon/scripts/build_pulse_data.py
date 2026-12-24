#!/usr/bin/env python3
"""Collect team activity for the 3-day hackathon into docs/data.json.

Walks every branch, not just main: teams work on feature branches and their
commits would otherwise be invisible.
"""
import json, re, subprocess, sys, os
from collections import defaultdict
from datetime import datetime, timezone, timedelta
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[2]
HACK, DOCS = ROOT / "hackathon", ROOT / "docs"
REPO = os.environ.get("PULSE_REPO", "egovernments/hcm-hackathon")
BOTS = {"dependabot[bot]", "github-actions[bot]", "renovate[bot]"}

# Hackathon window, IST (UTC+5:30). Kickoff was 10:00 on day 1.
START = datetime(2026, 12, 22, 4, 30, tzinfo=timezone.utc)   # 10:00 IST
END   = datetime(2026, 12, 24, 16, 30, tzinfo=timezone.utc)  # 22:00 IST day 3
BUCKET_H = 1      # one bar per hour
SPARK_HOURS = 24  # rolling window shown on each card


def git(*args):
    """Local git. The checkout carries every branch, so the collector no
    longer needs the API to walk them."""
    r = subprocess.run(["git", *args], capture_output=True, text=True,
                       cwd=ROOT, timeout=300)
    return r.stdout if r.returncode == 0 else None


def gh(path):
    r = subprocess.run(["gh", "api", "--paginate", path],
                       capture_output=True, text=True, timeout=240)
    if r.returncode != 0:
        print(f"warn: {path}: {r.stderr.strip()[:110]}", file=sys.stderr)
        return []
    try:
        return json.loads(r.stdout) if r.stdout.strip() else []
    except json.JSONDecodeError:
        return []


def module_of(path):
    p = path.split("/")
    if p[0] == "health-campaign-services":
        return "/".join(p[1:3]) if len(p) > 2 else p[0]
    if p[0] in ("DIGIT-Frontend", "DIGIT-Frontend-core"):
        for i, seg in enumerate(p):
            if seg == "modules" and i + 1 < len(p):
                return p[i + 1]
        return p[0]
    if p[0] == "DIGIT-UI-LIBRARIES":
        return "/".join(p[1:3]) if len(p) > 2 else p[0]
    return p[0]


NOREPLY = re.compile(r"\d+\+([^@]+)@users\.noreply\.github\.com$")


def ids_of(name, email):
    """Every identifier a commit can be matched on.

    git records no GitHub login, so a commit carries only an author name and
    an email. Matching on the name alone comes up short -- Pradeep commits as
    pradeep-egov while his handle is pradeepkumarcm-egov -- so the login
    embedded in a GitHub noreply address is read too. The same three-way match
    is used by the scorer, where it was checked against GitHub's own
    author.login for all nine teams and agreed on every one.
    """
    email = (email or "").strip().lower()
    out = {(name or "").strip().lower(), email.split("@")[0]}
    m = NOREPLY.match(email)
    if m:
        out.add(m.group(1))
    return {x for x in out if x}


def link_aliases(commits, who):
    """Resolve the identities one person uses under whichever of them is known.

    Naveen Renati has 157 commits as <naveen.renati@egovernments.org> and 38
    as <154230258+naveenr-egov@users.noreply.github.com>. teams.yml knows him
    as "Naveen R" with the handle naveenr-egov, so the noreply address finds
    him and the work address does not -- and 157 of his commits went to
    nobody. GitHub's API resolved both because it stores a verified email on
    the account; git does not.

    Two commits sharing an author name, or an email, are the same person, so
    identities are grouped on both and a group that contains any known handle
    is known throughout.
    """
    parent = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb

    for c in commits:
        ids = sorted(c.get("_ids") or ())
        for other in ids[1:]:
            union(ids[0], other)
    # A group inherits the first member its identities point at.
    owner = {}
    for ident, team in who.items():
        if ident in parent:
            owner.setdefault(find(ident), team)
    for c in commits:
        if any(i in who for i in (c.get("_ids") or ())):
            continue
        for i in (c.get("_ids") or ()):
            t = owner.get(find(i)) if i in parent else None
            if t:
                c["_ids"] = set(c["_ids"]) | {next(k for k, v in who.items()
                                                   if v == t)}
                break
    return commits


def local_commits(since):
    """Every commit since kickoff, with the branches it appears on, from git.

    This used to ask the API for the commits on each branch in turn. The repo
    is at 308 branches and the window is the whole event, so that ran to
    several hundred requests per build; with nine teams pushing, the workflow
    fires far more often than hourly and the installation token's limit was
    being exhausted. Twenty-two of twenty-seven builds in one hour failed or
    were cancelled, and the board stopped refreshing on judging day.

    The checkout already has every branch -- fetch-depth: 0 plus an explicit
    refs/heads/* fetch -- so this is a local walk: about three seconds, and
    no API calls at all.
    """
    names = [b.strip() for b in
             (git("branch", "-r", "--format=%(refname:short)") or "").splitlines()
             if b.strip() and "HEAD" not in b
             and not b.strip().startswith("origin/dependabot/")]
    on = {}
    for br in names:
        short = br[len("origin/"):] if br.startswith("origin/") else br
        for sha in (git("log", f"--since={since}", "--format=%H", br) or "").split():
            on.setdefault(sha, set()).add(short)
    out = []
    raw = git("log", "--all", f"--since={since}",
              "--format=%H%x1f%aI%x1f%an%x1f%ae%x1f%s%x1e") or ""
    for rec in raw.split("\x1e"):
        rec = rec.strip("\n")
        if not rec:
            continue
        f = rec.split("\x1f")
        if len(f) < 5:
            continue
        sha, when, nm, em, subj = f[0], f[1], f[2], f[3], "\x1f".join(f[4:])
        if sha not in on:
            continue
        try:
            utc = datetime.fromisoformat(when).astimezone(timezone.utc)
        except ValueError:
            continue
        out.append({"sha": sha,
                    "commit": {"message": subj,
                               "author": {"date": utc.strftime("%Y-%m-%dT%H:%M:%SZ")}},
                    "author": {"login": nm},
                    "_ids": ids_of(nm, em),
                    "_branches": on[sha]})
    return out


def main():
    now = datetime.now(timezone.utc)
    teams = yaml.safe_load((HACK / "teams.yml").read_text())
    # A member may own more than one GitHub account: people push with one and
    # commit under another's email. github: may be a string or a list.
    who = {}
    for t in teams:
        for m in t["members"]:
            g = m.get("github")
            if not g:
                continue
            for login in ([g] if isinstance(g, str) else g):
                who[login.lower()] = (t["slug"], m["name"])
        # Also key on the member's name as written and as an email local part,
        # so a commit made under a work address still finds its owner.
        for m in t["members"]:
            for k in (m["name"].lower(), m["name"].lower().replace(" ", ".")):
                who.setdefault(k, (t["slug"], m["name"]))

    since = START.strftime("%Y-%m-%dT%H:%M:%SZ")
    # A commit usually exists on several branches once it is merged, and
    # local_commits records every branch it appears on rather than whichever
    # happened to be scanned first.
    commits = link_aliases(local_commits(since), who)
    branches = sorted({b for c in commits for b in c["_branches"]})


    def pick_branch(brs, slug):
        """Where the work actually lives: merged -> main, else the team's own
        branch, else whichever branch holds it."""
        if "main" in brs:
            return "main"
        if slug in brs:
            return slug
        return sorted(brs)[0]

    act = {t["slug"]: {"commits": [], "buckets": defaultdict(int), "people": set(),
                       "branches": set(), "modules": defaultdict(int)}
           for t in teams}
    bots = 0

    nb = max(1, int((END - START).total_seconds() // 3600 // BUCKET_H))
    for c in commits:
        login = (c.get("author") or {}).get("login") or ""
        if login in BOTS or login.endswith("[bot]"):
            bots += 1
            continue
        sn = next((who[i] for i in c.get("_ids") or () if i in who), None)
        if not sn:
            continue
        slug, name = sn
        when = c["commit"]["author"]["date"]
        dt = datetime.strptime(when, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        a = act[slug]
        a["commits"].append({"when": when, "by": name, "sha": c["sha"][:7],
                             "msg": c["commit"]["message"].split("\n")[0][:90],
                             "branch": pick_branch(c["_branches"], slug)})
        idx = int((dt - START).total_seconds() // 3600 // BUCKET_H)
        if 0 <= idx < nb:
            a["buckets"][idx] += 1
        a["people"].add(name)
        a["branches"] |= c["_branches"]

    for a in act.values():
        if not a["commits"]:
            continue
        a["commits"].sort(key=lambda x: x["when"], reverse=True)
        # Files of the latest commit, from git. One request per team is small
        # next to the branch walk, but it is still nine a build against a
        # token that was running out.
        names = git("show", "--name-only", "--format=",
                    a["commits"][0]["sha"]) or ""
        for fn in [x for x in names.splitlines() if x.strip()][:60]:
            a["modules"][module_of(fn)] += 1

    pr_count = defaultdict(int)
    for p in gh(f"repos/{REPO}/pulls?state=open&per_page=100"):
        login = (p.get("user") or {}).get("login") or ""
        if login in BOTS:
            continue
        sn = who.get(login.lower())
        if sn:
            pr_count[sn[0]] += 1

    # A rolling window of the last 24 hours, and only the hours that have
    # actually happened. Spanning the full 56 hours from the start left every
    # card with a row of empty stubs that read as a broken rule, and momentum
    # over the last day is what matters during the event anyway.
    elapsed = min(nb, int((now - START).total_seconds() // 3600 // BUCKET_H) + 1)
    lo = max(0, elapsed - SPARK_HOURS)

    h1 = (now - timedelta(hours=1)).isoformat()
    feed = []
    for t in teams:
        for c in act[t["slug"]]["commits"][:15]:
            feed.append({**c, "team": t["name"]})
    feed.sort(key=lambda x: x["when"], reverse=True)

    out = []
    for t in teams:
        a = act[t["slug"]]
        cs = a["commits"]
        out.append({
            "name": t["name"], "slug": t["slug"], "usecase": t["usecase"],
            "total": len(cs),
            "hour": sum(1 for c in cs if c["when"] > h1),
            "last": cs[0] if cs else None,
            "people": sorted(a["people"]),
            "branches": sorted(a["branches"])[:3],
            "prs": pr_count.get(t["slug"], 0),
            "modules": [m for m, _ in sorted(a["modules"].items(), key=lambda x: -x[1])[:3]],
            "spark": [a["buckets"].get(i, 0) for i in range(lo, elapsed)],
        })

    DOCS.mkdir(exist_ok=True)
    (DOCS / "data.json").write_text(json.dumps({
        "repo": REPO, "generated": now.isoformat(timespec="seconds"),
        "start": START.isoformat(), "end": END.isoformat(),
        "bucket_hours": BUCKET_H, "spark_hours": min(SPARK_HOURS, elapsed - lo),
        "teams": out, "feed": feed[:15], "bots_skipped": bots,
        "branches_scanned": len(branches),
    }, separators=(",", ":")))
    print(f"docs/data.json  branches={len(branches)} commits={len(commits)} "
          f"active={sum(1 for t in out if t['total'])}/{len(out)} bots={bots}")


if __name__ == "__main__":
    main()
