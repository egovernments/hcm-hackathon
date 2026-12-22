#!/usr/bin/env python3
"""Knock-knock dashboard: who is coding, and on what.

Reads hackathon/teams.yml, pulls recent commits, writes hackathon/pulse.html.
One row per team, most recently active first.
"""
import json, subprocess, html, sys
from collections import defaultdict
from datetime import datetime, timezone, timedelta
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[2]
HACK = ROOT / "hackathon"
REPO = "egovernments/hcm-hackathon"
BOTS = {"dependabot[bot]", "github-actions[bot]", "renovate[bot]"}
DAYS = 14


def gh(path):
    r = subprocess.run(["gh", "api", "--paginate", path],
                       capture_output=True, text=True, timeout=180)
    if r.returncode != 0:
        print(f"  warn: {path} -> {r.stderr.strip()[:80]}", file=sys.stderr)
        return []
    return json.loads(r.stdout) if r.stdout.strip() else []


def ago(dt, now):
    s = (now - dt).total_seconds()
    if s < 90:    return "just now"
    if s < 3600:  return f"{int(s//60)} min ago"
    if s < 86400: return f"{int(s//3600)} hr ago"
    return f"{int(s//86400)}d ago"


def main():
    now = datetime.now(timezone.utc)
    teams = yaml.safe_load((HACK / "teams.yml").read_text())
    who = {}
    for t in teams:
        for m in t["members"]:
            if m["github"]:
                who[m["github"].lower()] = (t["slug"], m["name"])

    since = (now - timedelta(days=DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
    commits = gh(f"repos/{REPO}/commits?per_page=100&since={since}")

    act = {t["slug"]: {"n": 0, "days": defaultdict(int), "last": None,
                       "people": set(), "msg": "", "by": ""} for t in teams}
    unknown, bots = defaultdict(int), 0

    for c in commits:
        login = ((c.get("author") or {}).get("login") or "")
        if login in BOTS:
            bots += 1
            continue
        when = datetime.strptime(c["commit"]["author"]["date"],
                                 "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        key = login.lower()
        if key not in who:
            if login:
                unknown[login] += 1
            continue
        slug, name = who[key]
        a = act[slug]
        a["n"] += 1
        a["days"][when.date().isoformat()] += 1
        a["people"].add(name)
        if a["last"] is None or when > a["last"]:
            a["last"] = when
            a["msg"] = c["commit"]["message"].split("\n")[0][:72]
            a["by"] = name

    days = [(now.date() - timedelta(days=i)).isoformat() for i in range(DAYS - 1, -1, -1)]
    peak = max((max(a["days"].values()) if a["days"] else 0) for a in act.values()) or 1

    rows = []
    for t in teams:
        a = act[t["slug"]]
        rows.append({"name": t["name"], "usecase": t["usecase"], "n": a["n"],
                     "last": a["last"], "msg": a["msg"], "by": a["by"],
                     "people": sorted(a["people"]),
                     "mapped": sum(1 for m in t["members"] if m["github"]),
                     "size": len(t["members"]),
                     "spark": [a["days"].get(d, 0) for d in days]})
    rows.sort(key=lambda r: (r["last"] is None, -(r["last"].timestamp() if r["last"] else 0)))

    e = html.escape
    live = [r for r in rows if r["n"]]
    out = []
    for r in rows:
        quiet = "" if r["n"] else " quiet"
        spark = "".join(
            f'<i style="height:{max(2, round(14*v/peak)) if v else 2}px;'
            f'opacity:{1 if v else .22}" title="{d}: {v}"></i>'
            for d, v in zip(days, r["spark"]))
        if r["n"]:
            when = f'<span class="when">{e(ago(r["last"], now))}</span>'
            msg = (f'<div class="msg">{e(r["msg"])} '
                   f'<span class="by">— {e(r["by"])}</span></div>')
        else:
            when = '<span class="when none">no commits yet</span>'
            gap = r["size"] - r["mapped"]
            msg = (f'<div class="msg none">{gap} of {r["size"]} members have no GitHub '
                   f'username — their commits cannot be seen</div>' if gap else
                   '<div class="msg none">roster mapped, nothing pushed yet</div>')
        uc = (f'<span class="uc">{e(str(r["usecase"]))}</span>' if r["usecase"]
              else '<span class="uc none">no use case</span>')
        out.append(f"""<li class="row{quiet}">
  <div class="top"><span class="team">{e(r['name'])}</span>{uc}{when}</div>
  {msg}
  <div class="meta"><span class="spark">{spark}</span>
    <span class="n">{r['n']} commit{'' if r['n']==1 else 's'}</span>
    <span class="ppl">{e(', '.join(r['people']))}</span></div>
</li>""")

    warn = ""
    if unknown:
        lst = ", ".join(f"{k} ({v})" for k, v in sorted(unknown.items(), key=lambda x: -x[1]))
        warn = (f'<p class="warn">Commits from people not listed in '
                f'<code>teams.yml</code>, so not shown against any team: {e(lst)}</p>')

    CSS = """
*,*::before,*::after{box-sizing:border-box}
:root{--ground:#F1F3F5;--surface:#fff;--sunk:#E6EAEE;--ink:#161B20;--muted:#5B6670;
 --faint:#8A949D;--line:#DCE2E7;--accent:#1D6FB8;--warnc:#B07012;
 --sans:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
 --mono:ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,monospace}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){
 --ground:#0F1316;--surface:#161B20;--sunk:#222A31;--ink:#E9EDF0;--muted:#8D98A3;
 --faint:#6B757E;--line:#252C33;--accent:#3E8CBF;--warnc:#C2842E}}
:root[data-theme="dark"]{--ground:#0F1316;--surface:#161B20;--sunk:#222A31;
 --ink:#E9EDF0;--muted:#8D98A3;--faint:#6B757E;--line:#252C33;--accent:#3E8CBF;
 --warnc:#C2842E}
body{margin:0;background:var(--ground);color:var(--ink);font-family:var(--sans);
 font-size:15px;line-height:1.5}
.wrap{max-width:760px;margin:0 auto;padding:36px 20px 64px}
h1{font-size:25px;font-weight:650;letter-spacing:-.02em;margin:0}
.sub{color:var(--muted);font-size:13.5px;margin:6px 0 0}
.stamp{font-family:var(--mono);font-size:11px;color:var(--faint);margin:4px 0 0}
ul{list-style:none;margin:26px 0 0;padding:0;display:flex;flex-direction:column;gap:9px}
.row{background:var(--surface);border:1px solid var(--line);border-radius:7px;
 padding:13px 15px}
.row.quiet{opacity:.62}
.top{display:flex;align-items:baseline;gap:9px;flex-wrap:wrap}
.team{font-weight:600;font-size:15.5px}
.uc{font-family:var(--mono);font-size:11px;background:var(--sunk);color:var(--muted);
 border-radius:4px;padding:2px 6px}
.uc.none{background:transparent;color:var(--faint)}
.when{margin-left:auto;font-family:var(--mono);font-size:11.5px;color:var(--accent)}
.when.none{color:var(--faint)}
.msg{margin-top:5px;font-size:13.5px}
.msg.none{color:var(--faint);font-size:12.5px}
.by{color:var(--muted)}
.meta{display:flex;align-items:center;gap:12px;margin-top:9px;flex-wrap:wrap}
.spark{display:inline-flex;align-items:flex-end;gap:2px;height:14px}
.spark i{width:5px;background:var(--accent);border-radius:1px;display:block}
.n{font-family:var(--mono);font-size:11.5px;color:var(--muted);
 font-variant-numeric:tabular-nums}
.ppl{font-size:11.5px;color:var(--faint);overflow:hidden;text-overflow:ellipsis;
 white-space:nowrap}
.warn{margin:22px 0 0;padding:11px 13px;background:var(--surface);
 border:1px solid var(--line);border-left:3px solid var(--warnc);border-radius:6px;
 font-size:12.5px;color:var(--muted)}
code{font-family:var(--mono);font-size:11.5px}
footer{margin-top:28px;color:var(--faint);font-size:12px}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
"""
    HTML = f"""<title>HCM Hackathon — who's coding</title>
<style>{CSS}</style>
<div class="wrap">
  <h1>Knock knock</h1>
  <p class="sub">{len(live)} of {len(rows)} teams have pushed in the last {DAYS} days.
     Most recent first.</p>
  <p class="stamp">{e(REPO)} · {now.strftime('%d %b %Y, %H:%M UTC')}</p>
  <ul>{''.join(out)}</ul>
  {warn}
  <footer>Each bar is one day, {DAYS} days to now. Bot commits ignored
  ({bots} skipped).</footer>
</div>"""
    p = HACK / "pulse.html"
    p.write_text(HTML)
    print(f"wrote {p.relative_to(ROOT)} ({len(HTML)}b) active={len(live)}/{len(rows)} "
          f"bots_skipped={bots}")
    if unknown:
        print(f"  unattributed: {dict(unknown)}")


if __name__ == "__main__":
    main()
