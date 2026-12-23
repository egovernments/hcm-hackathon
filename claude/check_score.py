"""Our score on the organisers' leaderboard, before we push: runs their own script (hackathon/scripts/score_teams.py on main) on the local files.
python3 claude/check_score.py      needs git, a logged-in gh, and pyyaml. Changes nothing.
Ends with an error when the score would fall or the script finds a secret or personal data."""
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
    for area, was in now["areas"].items():
        print(f"{area:15} {was['score']:3} -> {new['areas'][area]['score']:3}   {new['areas'][area]['note']}")
    print(f"{'TOTAL':15} {now['total']:3} -> {new['total']:3}   (builds: only runs that are already on GitHub)")
    print("What to do next:", json.dumps(new["next"]), "\nFindings:", new["flags"] or "none")
    if new["flags"] or new["total"] < now["total"]:
        sys.exit("STOP: do not push. The score would fall, or there is a secret or personal data.")


if __name__ == "__main__":
    main()
