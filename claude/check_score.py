"""Our score on the organisers' leaderboard, before we push: runs their own script (hackathon/scripts/score_teams.py on main) on the local files.
python3 claude/check_score.py      needs git, a logged-in gh, and pyyaml. Changes nothing.
Ends with an error when an area would lose points compared with our branch on GitHub, or the script finds a secret or personal data."""
import json
import re
import subprocess
import sys

TEAM = "the-daily-dozen"


def git(*args):
    return subprocess.run(["git", *args], capture_output=True, text=True).stdout


def local_compare():
    """The same answer as GitHub's compare call, but for the local branch with its unsaved and new files."""
    base = git("merge-base", "origin/main", "HEAD").strip()
    diff = git("diff", "--no-renames", base) + "".join(git("diff", "--no-index", "/dev/null", f) for f in git("ls-files", "--others", "--exclude-standard").splitlines())
    files = []
    for part in re.split(r"(?m)^(?=diff --git )", diff):
        if name := re.match(r"diff --git a/.*? b/(.*)", part):
            patch = part[part.find("\n@@") + 1:] if "\n@@" in part else ""
            files.append({"filename": name[1], "patch": patch, "additions": len(re.findall(r"(?m)^\+", patch)), "deletions": len(re.findall(r"(?m)^-", patch))})
    log = git("log", "--format=%aI%x1f%B%x1e", f"{base}..HEAD").split("\x1e")
    commits = [dict(zip(("date", "message"), c.strip().split("\x1f", 1), strict=True)) for c in log if c.strip()]
    utc = lambda d: subprocess.run(["date", "-u", "-d", d, "+%Y-%m-%dT%H:%M:%SZ"], capture_output=True, text=True).stdout.strip()
    return {"files": files, "commits": [{"commit": {"message": c["message"], "author": {"date": utc(c["date"])}}} for c in commits]}


def main():
    subprocess.run(["git", "fetch", "-q", "origin", "main", TEAM], check=True)
    their = {"__file__": git("rev-parse", "--show-toplevel").strip() + "/hackathon/scripts/score_teams.py", "__name__": "score_teams"}
    exec(compile(git("show", "origin/main:hackathon/scripts/score_teams.py"), "score_teams.py", "exec"), their)
    now, ask = their["score_team"](TEAM, TEAM, None), their["gh"]
    their["gh"] = lambda path, default=None: local_compare() if "/compare/" in path else ask(path, default)
    new = their["score_team"](TEAM, TEAM, None)
    full = {key: points for key, points, *_ in their["AREAS"]}
    lost = []
    for area, was in now["areas"].items():
        got = new["areas"][area]
        print(f"{area:15} {was['score']:3} -> {got['score']:3} of {got['max'] or full[area]}   {got['note']}")
        if got["score"] < was["score"] and area != "progress":          # progress falls with time; a push can only raise it
            lost.append(area)
    print(f"{'TOTAL':15} {now['total']:3} -> {new['total']:3}")
    if not new["areas"]["builds"]["max"]:
        print(f"builds: no run on our branch yet, up to {full['builds']} more when CI passes there")
    print("What to do next:", json.dumps(new["next"]), "\nFindings:", new["flags"] or "none")
    if lost or new["flags"]:
        sys.exit(f"STOP: do not push. Points would be lost in: {', '.join(lost) or 'security (see findings)'}")


if __name__ == "__main__":
    main()
