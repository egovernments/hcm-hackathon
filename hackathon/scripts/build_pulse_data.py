#!/usr/bin/env python3
"""Collect team programming activity into docs/data.json."""
import json, subprocess, sys, os
from collections import defaultdict
from datetime import datetime, timezone, timedelta
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[2]
HACK, DOCS = ROOT / "hackathon", ROOT / "docs"
REPO = os.environ.get("PULSE_REPO", "egovernments/hcm-hackathon")
BOTS = {"dependabot[bot]", "github-actions[bot]", "renovate[bot]"}
DAYS = 14


def gh(path):
    r = subprocess.run(["gh", "api", "--paginate", path],
                       capture_output=True, text=True, timeout=240)
    if r.returncode != 0:
        print(f"warn: {path}: {r.stderr.strip()[:120]}", file=sys.stderr)
        return []
    try:
        return json.loads(r.stdout) if r.stdout.strip() else []
    except json.JSONDecodeError:
        return []


def module_of(path):
    """Human label for the part of the stack a file belongs to."""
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
    who = {m["github"].lower(): (t["slug"], m["name"])
           for t in teams for m in t["members"] if m["github"]}

    since = (now - timedelta(days=DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
    commits = gh(f"repos/{REPO}/commits?per_page=100&since={since}")
    prs = gh(f"repos/{REPO}/pulls?state=open&per_page=100")

    act = {t["slug"]: {"commits": [], "days": defaultdict(int), "people": set(),
                       "modules": defaultdict(int), "add": 0, "dele": 0}
           for t in teams}
    bots = 0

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
        a = act[slug]
        a["commits"].append({"when": when,
                             "msg": c["commit"]["message"].split("\n")[0][:90],
                             "by": name, "sha": c["sha"][:7]})
        a["days"][when[:10]] += 1
        a["people"].add(name)

    # Detail only for each team's latest commit — keeps API cost flat.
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
    for p in prs:
        login = (p.get("user") or {}).get("login") or ""
        if login in BOTS:
            continue
        sn = who.get(login.lower())
        if sn:
            pr_count[sn[0]] += 1

    days = [(now.date() - timedelta(days=i)).isoformat() for i in range(DAYS - 1, -1, -1)]
    d1 = (now - timedelta(days=1)).isoformat()
    h1 = (now - timedelta(hours=1)).isoformat()

    def streak(daymap):
        """Consecutive days with at least one commit, counting back from today."""
        n = 0
        for d in reversed(days):
            if daymap.get(d):
                n += 1
            elif n:
                break
        return n

    feed = []
    for t in teams:
        for c in act[t["slug"]]["commits"][:12]:
            feed.append({**c, "team": t["name"]})
    feed.sort(key=lambda x: x["when"], reverse=True)
    feed = feed[:12]

    out = []
    for t in teams:
        a = act[t["slug"]]
        cs = a["commits"]
        out.append({
            "name": t["name"], "slug": t["slug"], "usecase": t["usecase"],
            "total": len(cs),
            "today": sum(1 for c in cs if c["when"] > d1),
            "last": cs[0] if cs else None,
            "people": sorted(a["people"]),
            "prs": pr_count.get(t["slug"], 0),
            "modules": [m for m, _ in sorted(a["modules"].items(), key=lambda x: -x[1])[:3]],
            "add": a["add"], "dele": a["dele"],
            "hour": sum(1 for c in cs if c["when"] > h1),
            "streak": streak(a["days"]),
            "spark": [a["days"].get(d, 0) for d in days],
        })

    DOCS.mkdir(exist_ok=True)
    data = {"repo": REPO, "generated": now.isoformat(timespec="seconds"),
            "days": days, "teams": out, "feed": feed, "bots_skipped": bots}
    (DOCS / "data.json").write_text(json.dumps(data, separators=(",", ":")))
    print(f"docs/data.json  teams={len(out)} "
          f"active={sum(1 for t in out if t['total'])} bots_skipped={bots}")


if __name__ == "__main__":
    main()
