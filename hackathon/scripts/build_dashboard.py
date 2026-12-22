#!/usr/bin/env python3
"""Build dashboard data from teams.yml, usecases.yml and repo activity.

Writes hackathon/dashboard-data.json. Run from the repo root.
Repo activity is optional: pass --no-github to skip the API calls.
"""
import json, subprocess, sys, argparse
from collections import Counter, defaultdict
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[2]
HACK = ROOT / "hackathon"
REPO = "egovernments/hcm-hackathon"
BOTS = {"dependabot[bot]", "github-actions[bot]", "renovate[bot]"}


def gh(path):
    try:
        out = subprocess.run(["gh", "api", "--paginate", path],
                             capture_output=True, text=True, timeout=120)
        return json.loads(out.stdout) if out.returncode == 0 and out.stdout.strip() else []
    except Exception:
        return []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-github", action="store_true")
    args = ap.parse_args()

    teams = yaml.safe_load((HACK / "teams.yml").read_text())
    cases = yaml.safe_load((HACK / "usecases.yml").read_text())
    by_id = {c["id"]: c for c in cases}

    # --- roster health -------------------------------------------------
    login_to_team = {}
    for t in teams:
        t["resolved"] = sum(1 for m in t["members"] if m["github"])
        t["size"] = len(t["members"])
        t["unresolved_names"] = [m["name"] for m in t["members"] if not m["github"]]
        for m in t["members"]:
            if m["github"]:
                login_to_team.setdefault(m["github"].lower(), []).append(t["slug"])

    # --- coverage ------------------------------------------------------
    claims = defaultdict(list)
    for t in teams:
        if t["usecase"]:
            ids = t["usecase"] if isinstance(t["usecase"], list) else [t["usecase"]]
            for uid in ids:
                claims[uid].append(t["slug"])
                if uid not in by_id:
                    print(f"WARNING: {t['slug']} claims unknown use case {uid}", file=sys.stderr)

    coverage = [{
        "id": c["id"], "name": c["name"], "summary": " ".join(c["summary"].split()),
        "smes": c["smes"], "spoc": c["spoc"], "teams": claims.get(c["id"], []),
    } for c in cases]

    # --- SME load and conflicts ----------------------------------------
    sme_load = Counter(s for c in cases for s in c["smes"])

    # A panelist whose own team competes on a use case they judge.
    # One person can sit on several teams, so map name -> list of slugs.
    member_names = defaultdict(list)
    for t in teams:
        for m in t["members"]:
            member_names[m["name"].lower()].append(t["slug"])
    conflicts = []
    for c in cases:
        for sme in c["smes"]:
            for nm, slugs in member_names.items():
                # match on first name or full name, both directions
                if sme.lower() == nm or sme.lower() == nm.split()[0] or nm.startswith(sme.lower() + " "):
                    for slug in slugs:
                        conflicts.append({
                            "sme": sme, "usecase": c["id"], "team": slug,
                            "active": slug in claims.get(c["id"], []),
                        })
    # dedupe
    seen, uniq = set(), []
    for c in conflicts:
        k = (c["sme"], c["usecase"], c["team"])
        if k not in seen:
            seen.add(k); uniq.append(c)
    conflicts = uniq

    # --- repo activity --------------------------------------------------
    activity = {t["slug"]: {"commits": 0, "prs": 0, "authors": []} for t in teams}
    unattributed = Counter()
    bots = 0
    if not args.no_github:
        for c in gh(f"repos/{REPO}/commits?per_page=100"):
            login = ((c.get("author") or {}).get("login") or "").lower()
            if not login:
                continue
            if login in BOTS:
                bots += 1; continue
            for slug in login_to_team.get(login, []):
                activity[slug]["commits"] += 1
                if login not in activity[slug]["authors"]:
                    activity[slug]["authors"].append(login)
            if login not in login_to_team:
                unattributed[login] += 1
        for p in gh(f"repos/{REPO}/pulls?state=all&per_page=100"):
            login = ((p.get("user") or {}).get("login") or "").lower()
            if login in BOTS:
                bots += 1; continue
            for slug in login_to_team.get(login, []):
                activity[slug]["prs"] += 1
            if login and login not in login_to_team:
                unattributed[login] += 1

    data = {
        "repo": REPO,
        "teams": [{
            "slug": t["slug"], "name": t["name"], "lead": t["lead"],
            "usecase": t["usecase"], "size": t["size"], "resolved": t["resolved"],
            "unresolved_names": t["unresolved_names"],
            **activity[t["slug"]],
        } for t in teams],
        "coverage": coverage,
        "sme_load": sme_load.most_common(),
        "conflicts": conflicts,
        "unattributed": unattributed.most_common(),
        "bot_activity": bots,
        "totals": {
            "teams": len(teams),
            "usecases": len(cases),
            "member_slots": sum(t["size"] for t in teams),
            "resolved": sum(t["resolved"] for t in teams),
            "claimed": sum(1 for c in coverage if c["teams"]),
            "orphaned": sum(1 for c in coverage if not c["teams"]),
        },
    }
    out = HACK / "dashboard-data.json"
    out.write_text(json.dumps(data, indent=2))
    print(f"wrote {out.relative_to(ROOT)}")
    tt = data["totals"]
    print(f"  teams={tt['teams']} usecases={tt['usecases']} "
          f"roster={tt['resolved']}/{tt['member_slots']} "
          f"claimed={tt['claimed']} orphaned={tt['orphaned']}")
    print(f"  conflicts flagged={len(conflicts)} bot activity ignored={bots}")
    if unattributed:
        print(f"  UNATTRIBUTED authors: {dict(unattributed)}")


if __name__ == "__main__":
    main()
