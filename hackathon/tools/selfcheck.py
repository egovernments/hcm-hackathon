#!/usr/bin/env python3
"""Run the leaderboard's own rubric against your branch, before you push.

The board tells you what you scored. This tells you WHY, with the file and
line number next to every finding, so a flag is something you can see coming
rather than something you read off a wall display.

It imports its patterns from scripts/score_teams.py rather than copying them.
A copy would drift, and drift here is expensive: the personal-data patterns in
particular exist nowhere else. No scanner looks for Aadhaar numbers or Indian
mobile numbers, so without this script there is no way for a team to check
itself against them at all.

    python3 hackathon/tools/selfcheck.py                 # your branch vs main
    python3 hackathon/tools/selfcheck.py --branch dastak
    python3 hackathon/tools/selfcheck.py --strict        # exit 1 on red flags

This FIXES NOTHING and CHANGES NOTHING. It reads your diff and reports. What
you do about it is the part being scored.

Two areas cannot be checked from your machine: Builds reads your CI runs, and
the pull-request part of Hygiene reads the GitHub API. Both show as unknown.
"""
import argparse, re, subprocess, sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import score_teams as rubric          # the board's rubric, not a second copy

BASE = rubric.BASE


def git(*args):
    r = subprocess.run(["git", *args], capture_output=True, text=True,
                       cwd=rubric.ROOT, timeout=240)
    return r.stdout if r.returncode == 0 else None


def changed_files(ref):
    """The diff the board would score: git diff main...<ref>, with patches."""
    names = git("diff", "--name-only", "--diff-filter=d", f"{BASE}...{ref}")
    if names is None:
        sys.exit(f"cannot diff {BASE}...{ref} — is the branch name right, and "
                 f"do you have {BASE} fetched?")
    stat = git("diff", "--numstat", "--diff-filter=d", f"{BASE}...{ref}") or ""
    counts = {}
    for line in stat.splitlines():
        parts = line.split("\t")          # additions, deletions, path
        if len(parts) >= 3:
            a, d = parts[0], parts[1]
            counts["\t".join(parts[2:])] = (int(a) if a.isdigit() else 0,
                                            int(d) if d.isdigit() else 0)
    out = []
    for fn in filter(None, names.splitlines()):
        a, d = counts.get(fn, (0, 0))
        out.append({"filename": fn, "additions": a, "deletions": d,
                    "patch": git("diff", "--unified=0", f"{BASE}...{ref}",
                                 "--", fn) or ""})
    return out


def numbered_adds(patch):
    """Added lines paired with their line number in the new file.

    score_teams only needs the text, so it throws the numbers away. Here the
    number is most of the value: "a credential somewhere in this 800-line
    file" is not an actionable finding.
    """
    out, lineno = [], 0
    for line in (patch or "").splitlines():
        if line.startswith("@@"):
            m = re.search(r"\+(\d+)", line)
            lineno = int(m.group(1)) if m else 0
        elif line.startswith("+") and not line.startswith("+++"):
            out.append((lineno, line[1:]))
            lineno += 1
        elif not line.startswith("-"):
            lineno += 1
    return out


def mask(s, keep=2):
    """Never echo a credential or someone's phone number back in full."""
    s = s.strip()
    return s if len(s) <= keep * 2 else f"{s[:keep]}{'*' * min(8, len(s) - keep * 2)}{s[-keep:]}"


def commits_on(ref):
    """Local commits in the range, bots excluded as the board excludes them.

    The board matches bots by GitHub login, which git does not record. Falling
    back to the author name costs nothing in practice -- the bot accounts
    commit under names that carry the same marker.
    """
    raw = git("log", "--format=%H%x1f%aI%x1f%an%x1f%B%x1e", f"{BASE}..{ref}") or ""
    out = []
    for rec in filter(None, (r.strip("\n") for r in raw.split("\x1e"))):
        parts = rec.split("\x1f")
        if len(parts) < 4:
            continue
        sha, when, who, msg = parts[0], parts[1], parts[2], parts[3]
        if who.endswith("[bot]") or who in rubric.BOTS:
            continue
        out.append({"sha": sha[:8], "when": datetime.fromisoformat(when),
                    "who": who, "msg": msg.strip()})
    return out


def staleness(ref):
    """The board scores origin, not your working copy. Say so when they differ."""
    warn = []
    if git("rev-parse", BASE) != git("rev-parse", f"origin/{BASE}"):
        warn.append(f"your {BASE} is behind origin/{BASE} — run git fetch, or this "
                    f"compares against a stale base")
    if ref == "HEAD":
        if (git("status", "--porcelain") or "").strip():
            warn.append("you have uncommitted changes; the board only ever sees "
                        "what you have pushed")
        up = (git("rev-parse", "--abbrev-ref", "HEAD@{upstream}") or "").strip()
        if up and git("rev-parse", "HEAD") != git("rev-parse", up):
            warn.append(f"HEAD differs from {up} — push before expecting the board "
                        f"to agree")
    return warn


def check(ref, show_all=False):
    files = changed_files(ref)
    authored = [f for f in files if not rubric.JUNK.search(f["filename"])
                                 and not rubric.LOCKFILE.search(f["filename"])]
    junk = [f for f in files if rubric.JUNK.search(f["filename"])]
    big = [f for f in files if (f["additions"] + f["deletions"]) > 20000]
    commits = commits_on(ref)
    adds = sum(f["additions"] for f in authored)

    if not authored or not commits:
        print(f"\n  Nothing to score on {ref} yet: "
              f"{len(commits)} commits, {len(authored)} files of your own.")
        return 0, []

    areas, tips, evidence = {}, [], []

    def area(key, score, mx, note):
        areas[key] = (score, mx, note)

    # ---- 1. Code quality (the scored half: tests) ---------------------
    src = [f for f in authored if not rubric.TEST.search(f["filename"])
                               and not rubric.DOC.search(f["filename"])]
    tests = [f for f in authored if rubric.TEST.search(f["filename"])]
    asserts = 0
    hollow = []
    for f in tests:
        n = sum(len(rubric.ASSERT.findall(l)) for _, l in numbered_adds(f["patch"]))
        asserts += n
        if n == 0:
            hollow.append(f["filename"])
    t_pts = min(10, round(10 * len(tests) / max(1, len(src)) * 3)) if src else 0
    if t_pts < 10:
        tips.append((10 - t_pts, "Add tests next to your code"))
    area("code quality", t_pts, 10,
         f"{len(tests)} test files, {asserts} assertions "
         f"({len(tests)}:{len(src)} test-to-source); lint not scored")
    # Assertion counts are published on the board but deliberately not scored,
    # so this is a nudge, not a deduction. Files that assert nothing by design
    # (conftest.py, fixtures, seeds) will show up here and that is fine.
    for fn in hollow[:5]:
        evidence.append(("test file with no assertions", fn, "", "not scored"))

    # ---- 2. Builds — needs the GitHub API ----------------------------
    area("builds", None, 15, "needs your CI runs — check the board")

    # ---- 3. Security & privacy ---------------------------------------
    scanned = rubric.trivy_secrets("selfcheck", authored)
    flags = list(scanned) if scanned is not None else []
    for f in authored:
        skip_pii = bool(rubric.DOC.search(f["filename"]))
        for no, line in numbered_adds(f["patch"]):
            if scanned is None:              # trivy absent: same fallback as the board
                for label, rx in rubric.SECRETS:
                    m = rx.search(line)
                    if m:
                        flags.append({"kind": "secret", "what": label,
                                      "file": f["filename"]})
                        evidence.append((label, f"{f['filename']}:{no}",
                                         mask(m.group(0)), "credential"))
                        break
            if not skip_pii and not rubric.PII_SAFE.search(line):
                for label, rx in rubric.PII:
                    m = rx.search(line)
                    if m:
                        flags.append({"kind": "pii", "what": label,
                                      "file": f["filename"]})
                        evidence.append((label, f"{f['filename']}:{no}",
                                         mask(m.group(0)), "personal data"))
                        break
    seen, uniq = set(), []
    for fl in flags:
        k = (fl["kind"], fl["what"], fl["file"])
        if k not in seen:
            seen.add(k)
            uniq.append(fl)
    flags = uniq[:6]
    if scanned is not None:
        for fl in scanned:
            evidence.append((fl.get("what") or "secret", fl.get("file", ""), "",
                             "credential (trivy)"))

    sec, sn = 0, []
    if flags:
        sn.append(f"{len(flags)} credential/personal-data findings")
        tips.append((10, "Remove committed credentials or real personal data"))
    else:
        sec += 10
    scan_words = re.compile(r"(?i)(osv-scanner|npm audit|pip-audit|safety|snyk|trivy|"
                            r"gitleaks|detect-secrets|semgrep|bandit|dependency-check|"
                            r"owasp)")
    wf = [f for f in authored if "/.github/workflows/" in f["filename"]
                              or f["filename"].startswith(".github/workflows/")]
    declared = any(scan_words.search("\n".join(l for _, l in numbered_adds(f["patch"])))
                   for f in wf)
    note = any(re.search(r"(?i)(security|privacy|threat)", f["filename"])
               and rubric.DOC.search(f["filename"]) for f in authored)
    unknown = 18          # Builds 15 + the 3 hygiene points for opening a PR
    if note:
        sec += 10
        sn.append("privacy note")
    elif declared:
        # The board needs the workflow to have actually gone green. From here
        # we can see that you declared a scanner, not that it ran -- so this
        # is unknown, not missing. Six of nine teams are already green, and
        # telling them to "get CI passing" would be wrong.
        unknown += 10
        sn.append("declares a scan — the other 10 need that workflow green, "
                  "which only the board can see")
    else:
        sn.append("no dependency or secret scan, and no privacy note")
        tips.append((10, "Run a dependency or secret scan in CI, or write a "
                         "privacy note"))
    area("security & privacy", sec, 10 if (declared and not note) else 20,
         "; ".join(sn) or "clean")

    # ---- 4. Reusability ----------------------------------------------
    # The board reads the first 80 files only; match that or the numbers differ.
    body = "\n".join("\n".join(l for _, l in numbered_adds(f["patch"]))
                     for f in authored[:80])
    reu, rn = 0, []
    if rubric.CALLS.search(body):
        reu += 6
    else:
        rn.append("no call to an HCM/DIGIT service found")
        tips.append((6, "Call an existing HCM/DIGIT service instead of rebuilding it"))
    if any(re.search(r"(?i)(application\.(properties|ya?ml)|\.env|mdms|config)",
                     f["filename"]) for f in authored):
        reu += 5
    else:
        rn.append("settings not externalised")
        tips.append((5, "Move settings into config or env, not hardcoded"))
    hc = []
    for f in authored[:80]:
        if rubric.DOC.search(f["filename"]):   # documentation is not configuration
            continue
        for no, line in numbered_adds(f["patch"]):
            for m in rubric.HARDCODED.finditer(line):
                if rubric.RESERVED.search(m.group(0)):   # a reserved example domain
                    continue
                hc.append((f"{f['filename']}:{no}", m.group(0)))
    if hc:
        rn.append(f"{len(hc)} hardcoded environment URLs")
        tips.append((4, f"Replace {len(hc)} hardcoded environment URLs"))
        for where, url in hc[:5]:
            evidence.append(("hardcoded environment URL", where, mask(url, 12),
                             "costs 4"))
    else:
        reu += 4
    area("reusability", reu, 15, "; ".join(rn) or "reusable")

    # ---- 5. Commit quality -------------------------------------------
    conv = re.compile(r"^(feat|fix|docs|chore|refactor|test|build|ci|perf)(\(.+\))?!?:")
    weak = []
    good = 0
    for c in commits:
        head = c["msg"].split("\n")[0]
        if conv.match(head) or (len(head) >= 20 and
                                head.lower() not in ("fix", "update", "changes", "wip")):
            good += 1
        else:
            weak.append((c["sha"], head))
    refs = sum(1 for c in commits if re.search(r"#\d+", c["msg"]))
    avg = adds / len(commits)
    cq = round(6 * good / len(commits))
    cq += 2 if 0 < avg <= 400 else 1 if avg <= 1200 else 0
    cq += 2 if refs else 0
    cq = min(10, cq)
    if cq < 10:
        tips.append((10 - cq, "Write clear commit messages and reference issues"))
    area("commit quality", cq, 10,
         f"{good}/{len(commits)} clear, {refs} reference an issue, "
         f"{avg:.0f} added lines per commit")
    for sha, head in weak[:5]:
        evidence.append(("unclear commit message", sha, head[:48], "costs up to 6"))
    if not refs:
        evidence.append(("no commit references an issue", "", "put #12 in a message",
                         "costs 2"))

    # ---- 6. Hygiene ---------------------------------------------------
    hy, hn = 0, []
    if junk:
        hn.append(f"{len(junk)} dependency/build files committed")
        tips.append((4, f"Stop committing build output ({len(junk)} files)"))
        for f in junk[:5]:
            evidence.append(("build output committed", f["filename"], "", "costs 4"))
    else:
        hy += 4
    if big:
        hn.append(f"{len(big)} very large files")
        tips.append((3, f"Remove {len(big)} very large committed files"))
        for f in big[:5]:
            evidence.append(("very large file", f["filename"],
                             f"{f['additions'] + f['deletions']:,} lines changed",
                             "costs 3"))
    else:
        hy += 3
    hn.append("the pull-request point needs GitHub — check the board")
    area("hygiene", hy, 7, "; ".join(hn) or "clean")

    # ---- 7. Steady progress -------------------------------------------
    def block(dt):
        return int((dt.astimezone(timezone.utc) - rubric.START).total_seconds() // 3600 // 3)

    stamps = sorted(c["when"] for c in commits)
    first_b = block(stamps[0])
    now_b = int((datetime.now(timezone.utc) - rubric.START).total_seconds() // 3600 // 3)
    available = max(1, now_b - first_b + 1)
    active = len({block(t) for t in stamps})
    pr_pts = min(10, round(10 * active / available))
    if pr_pts < 10:
        tips.append((10 - pr_pts, "Keep committing through the event, not in one burst"))
    area("steady progress", pr_pts, 10,
         f"active in {active} of {available} three-hour blocks since you started")

    # ---- report --------------------------------------------------------
    got = sum(s for s, _, _ in areas.values() if s is not None)
    checkable = sum(m for s, m, _ in areas.values() if s is not None)
    print(f"\n  Self-check — {ref} vs {BASE}")
    print(f"  {len(commits)} commits, {len(authored)} files of your own, "
          f"{adds:,} added lines\n")
    for key, (s, mx, note) in areas.items():
        shown = f"{s}/{mx}" if s is not None else f" ?/{mx}"
        print(f"  {key:<20}{shown:>7}   {note}")
    print(f"\n  {got} of {checkable} points you can check from here. "
          f"Another {unknown} are only visible to the board.")

    if tips:
        print("\n  Worth the most, in order")
        for worth, what in sorted(tips, key=lambda x: -x[0]):
            print(f"   +{worth:<3} {what}")

    if evidence:
        shown = evidence if show_all else evidence[:12]
        print(f"\n  Evidence ({len(evidence)} findings"
              f"{'' if show_all else f', showing {len(shown)} — pass --all for the rest'})")
        for what, where, detail, why in shown:
            line = f"   {what:<34} {where}"
            if detail:
                line += f"  {detail}"
            print(f"{line}  [{why}]")

    for w in staleness(ref):
        print(f"\n  Note: {w}")
    if scanned is None:
        print("\n  trivy is not installed, so credentials fell back to the regex the "
              "board uses\n  as a backstop. The board itself scans with trivy.")
    print()
    return got, flags


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--branch", default="HEAD",
                    help="what to score (default: your current branch)")
    ap.add_argument("--all", action="store_true", help="show every finding")
    ap.add_argument("--strict", action="store_true",
                    help="exit 1 if a credential or personal-data flag is found")
    a = ap.parse_args()
    _, flags = check(a.branch, a.all)
    return 1 if (a.strict and flags) else 0


if __name__ == "__main__":
    sys.exit(main())
