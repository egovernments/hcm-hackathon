#!/usr/bin/env python3
"""Collect team activity for the 3-day hackathon into docs/data.json.

Walks every branch, not just main: teams work on feature branches and their
commits would otherwise be invisible.
"""
import json, subprocess, sys, os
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
END   = datetime(2026, 12, 24, 12, 30, tzinfo=timezone.utc)  # 18:00 IST day 3
BUCKET_H = 1      # one bar per hour
SPARK_HOURS = 24  # rolling window shown on each card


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

    since = START.strftime("%Y-%m-%dT%H:%M:%SZ")
    branches = [b["name"] for b in gh(f"repos/{REPO}/branches?per_page=100")
                if not b["name"].startswith("dependabot/")]

    # A commit usually exists on several branches once it is merged. Record
    # every branch it appears on rather than whichever happened to be scanned
    # first, which was alphabetical and so essentially arbitrary.
    by_sha = {}
    for br in branches:
        for c in gh(f"repos/{REPO}/commits?sha={br}&per_page=100&since={since}"):
            e = by_sha.setdefault(c["sha"], {"commit": c, "branches": set()})
            e["branches"].add(br)
    commits = []
    for e in by_sha.values():
        e["commit"]["_branches"] = e["branches"]
        commits.append(e["commit"])


    def pick_branch(brs, slug):
        """Where the work actually lives: merged -> main, else the team's own
        branch, else whichever branch holds it."""
        if "main" in brs:
            return "main"
        if slug in brs:
            return slug
        return sorted(brs)[0]

    act = {t["slug"]: {"commits": [], "buckets": defaultdict(int), "people": set(),
                       "branches": set(), "modules": defaultdict(int),
                       "add": 0, "dele": 0}
           for t in teams}
    bots = 0

    nb = max(1, int((END - START).total_seconds() // 3600 // BUCKET_H))
    for c in commits:
        login = (c.get("author") or {}).get("login") or ""
        if login in BOTS:
            bots += 1
            continue
        sn = who.get(login.lower())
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
        d = gh(f"repos/{REPO}/commits/{a['commits'][0]['sha']}")
        if isinstance(d, dict):
            for f in (d.get("files") or [])[:60]:
                a["modules"][module_of(f["filename"])] += 1
            st = d.get("stats") or {}
            a["add"], a["dele"] = st.get("additions", 0), st.get("deletions", 0)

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
            "add": a["add"], "dele": a["dele"],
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
