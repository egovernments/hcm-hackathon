#!/usr/bin/env python3
"""Quality leaderboard for the Health Campaigns Effectiveness Hackathon.

Scores a team's OWN work, which here means the diff between main and the
team's branch. Every team shares one repository containing the whole HCM
snapshot, so anything measured over the full tree would score the eGov
codebase, identically, for all nine teams.

Writes docs/scores.json. Judges decide; this is an input, not a result.
"""
import json, os, re, subprocess, sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[2]
HACK, DOCS = ROOT / "hackathon", ROOT / "docs"
REPO = os.environ.get("PULSE_REPO", "egovernments/hcm-hackathon")
BASE = "main"
MIN_COMMITS = 3          # below this a team is shown as Unranked, not last
DELIVERY_BONUS = 10      # added on top of the base; never subtracted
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
    ("Aadhaar-like 12-digit id", re.compile(r"(?<!\d)\d{4}[ -]?\d{4}[ -]?\d{4}(?!\d)")),
    ("Indian mobile number",     re.compile(r"(?<!\d)(\+91[ -]?)?[6-9]\d{9}(?!\d)")),
    ("real-looking email",       re.compile(r"[\w.+-]+@(?!example\.|test\.|localhost)"
                                            r"[\w-]+\.[a-z]{2,}")),
]
PII_SAFE = re.compile(r"(?i)(example|sample|dummy|fake|mock|test|fixture|placeholder|lorem)")

# Platform fit: is the work wired into HCM/DIGIT, and is it configurable?
PLATFORM = re.compile(r"(?i)(egov|digit|health-?campaign|hcm|mdms|project-?factory|"
                      r"individual|household|boundary|campaign-?manager)")
HARDCODED = re.compile(r"https?://(?!localhost|127\.0\.0\.1|example)[\w.-]+"
                       r"(egov|digit|azmk8s|amazonaws)[\w./-]*")


def gh(path, default=None):
    r = subprocess.run(["gh", "api", path], capture_output=True, text=True, timeout=180)
    if r.returncode != 0:
        return default
    try:
        return json.loads(r.stdout) if r.stdout.strip() else default
    except json.JSONDecodeError:
        return default


def added_lines(patch):
    return [l[1:] for l in (patch or "").splitlines()
            if l.startswith("+") and not l.startswith("+++")]


def score_team(slug, name, usecase):
    cmp = gh(f"repos/{REPO}/compare/{BASE}...{slug}")
    if cmp is None:
        return None
    files = cmp.get("files") or []
    commits = [c for c in (cmp.get("commits") or [])
               if ((c.get("author") or {}).get("login") or "") not in BOTS]

    authored = [f for f in files
                if not JUNK.search(f["filename"]) and not LOCKFILE.search(f["filename"])]
    junk = [f for f in files if JUNK.search(f["filename"])]
    big = [f for f in files if (f.get("additions", 0) + f.get("deletions", 0)) > 20000]
    adds = sum(f.get("additions", 0) for f in authored)

    # ---- red flags: scan only lines this team added -------------------
    flags = []
    for f in authored:
        for line in added_lines(f.get("patch")):
            for label, rx in SECRETS:
                if rx.search(line):
                    flags.append({"kind": "secret", "what": label, "file": f["filename"]})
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

    # ---- Delivery: do their builds pass ------------------------------
    # Delivery is a BONUS, never part of the base. As a scored area it made
    # adopting CI irrational: a team with a strong base diluted it by adding a
    # fourth area they could not yet score well, so CI only paid off above
    # roughly a 76% pass rate. A bonus can only ever help.
    wr = gh(f"repos/{REPO}/actions/runs?branch={slug}&per_page=20", {}) or {}
    team_runs = [r for r in (wr.get("workflow_runs") or [])
                 if r.get("name") not in OURS][:10]
    if team_runs:
        ok = sum(1 for r in team_runs if r.get("conclusion") == "success")
        bonus = round(DELIVERY_BONUS * ok / len(team_runs))
        delivery = {"max": DELIVERY_BONUS, "score": bonus, "bonus": True,
                    "note": f"{ok}/{len(team_runs)} builds green"}
    else:
        bonus = 0
        delivery = {"max": DELIVERY_BONUS, "score": 0, "bonus": True,
                    "note": "no CI yet — add one, it can only help"}
        tips.append(("Add a CI workflow that builds and tests", DELIVERY_BONUS))

    # ---- Hygiene: five equal checks ----------------------------------
    h, hn = 0, []
    if not junk: h += 5
    else:
        hn.append(f"{len(junk)} dependency/build files committed")
        tips.append((f"Stop committing build output and node_modules "
                     f"({len(junk)} files)", 5))
    if not big: h += 5
    else:
        hn.append(f"{len(big)} very large files")
        tips.append((f"Remove {len(big)} very large committed files", 5))
    if any(DOC.search(f["filename"]) for f in authored): h += 5
    else:
        hn.append("no README or spec")
        tips.append(("Add a README explaining what you built", 5))
    allprs = gh(f"repos/{REPO}/pulls?state=all&per_page=100", []) or []
    prs = [p for p in allprs if (p.get("head") or {}).get("ref", "").startswith(slug)]
    if prs: h += 5
    else:
        hn.append("no pull request opened")
        tips.append(("Open a pull request — no approval needed", 5))
    if adds and len(authored) <= 150: h += 5
    elif adds: hn.append("very wide change set")
    areas["hygiene"] = {"max": 25, "score": h, "note": "; ".join(hn) or "clean"}

    # ---- Craft: tests, focused commits, readable messages -------------
    src = [f for f in authored if not TEST.search(f["filename"]) and not DOC.search(f["filename"])]
    tests = [f for f in authored if TEST.search(f["filename"])]
    t_score = min(10, round(10 * len(tests) / max(1, len(src)) * 3)) if src else 0
    per = [c for c in commits]
    median_add = 0
    if per and adds:
        median_add = adds / len(per)
    c_score = 8 if 0 < median_add <= 400 else 5 if median_add <= 1200 else 2 if median_add else 0
    good = 0
    for c in commits:
        m = c["commit"]["message"].split("\n")[0]
        if re.match(r"^(feat|fix|docs|chore|refactor|test|build|ci|perf)(\(.+\))?!?:", m) \
           or (len(m) >= 20 and m.lower() not in ("fix", "update", "changes", "wip")):
            good += 1
    m_score = round(7 * good / len(commits)) if commits else 0
    if t_score < 10:
        tips.append(("Add tests next to your code", 10 - t_score))
    if m_score < 7:
        tips.append(("Write commit messages that say what changed", 7 - m_score))
    if c_score < 8:
        tips.append(("Commit in smaller, focused changes", 8 - c_score))
    areas["craft"] = {"max": 25, "score": t_score + c_score + m_score,
                      "note": f"{len(tests)} test files, {len(commits)} commits, "
                              f"{good} clear messages"}

    # ---- Platform fit: built on HCM/DIGIT, and configurable ----------
    body = "\n".join("\n".join(added_lines(f.get("patch"))) for f in authored[:80])
    paths = " ".join(f["filename"] for f in authored)
    p, pn = 0, []
    if PLATFORM.search(paths) or PLATFORM.search(body): p += 10
    else:
        pn.append("no visible HCM/DIGIT integration")
        tips.append(("Call an existing HCM/DIGIT service instead of rebuilding it", 10))
    if any(re.search(r"(?i)(application\.(properties|ya?ml)|\.env|mdms|config)", f["filename"])
           for f in authored): p += 8
    else:
        pn.append("no externalised configuration")
        tips.append(("Move settings into config or env, not hardcoded", 8))
    hc = HARDCODED.findall(body)
    if not hc: p += 7
    else:
        pn.append(f"{len(hc)} hardcoded environment URLs")
        tips.append((f"Replace {len(hc)} hardcoded environment URLs", 7))
    areas["platform"] = {"max": 25, "score": p, "note": "; ".join(pn) or "well integrated"}

    possible = sum(a["max"] for a in areas.values())
    got = sum(a["score"] for a in areas.values())
    total = min(100, round(100 * got / possible) + bonus) if possible else 0
    areas["delivery"] = delivery

    ranked = len(commits) >= MIN_COMMITS and adds > 0
    return {
        "slug": slug, "name": name, "usecase": usecase,
        "ranked": ranked, "total": total if ranked else None,
        "areas": areas, "flags": flags,
        "next": [{"do": d, "worth": w}
                 for d, w in sorted(tips, key=lambda x: -x[1])[:3] if w > 0],
        "stats": {"commits": len(commits), "files": len(authored), "added": adds},
        "why_unranked": None if ranked else
            f"needs {MIN_COMMITS} commits with code ({len(commits)} so far)",
    }


def main():
    teams = yaml.safe_load((HACK / "teams.yml").read_text())
    out = []
    for t in teams:
        r = score_team(t["slug"], t["name"], t.get("usecase"))
        if r:
            out.append(r)
            print(f"  {t['name']:<20} "
                  f"{('#' + str(r['total'])) if r['ranked'] else 'unranked':>9}  "
                  f"flags={len(r['flags'])}")
    ranked = sorted([t for t in out if t["ranked"]], key=lambda x: -x["total"])
    for i, t in enumerate(ranked, 1):
        t["rank"] = i
    DOCS.mkdir(exist_ok=True)
    (DOCS / "scores.json").write_text(json.dumps({
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "repo": REPO, "base": BASE, "min_commits": MIN_COMMITS,
        "teams": out,
    }, separators=(",", ":")))
    print(f"  wrote docs/scores.json — {len(ranked)} ranked, {len(out)-len(ranked)} unranked")


if __name__ == "__main__":
    main()
