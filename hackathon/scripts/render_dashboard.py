#!/usr/bin/env python3
"""Render hackathon/dashboard.html from hackathon/dashboard-data.json."""
import json, html, subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HACK = ROOT / "hackathon"
D = json.loads((HACK / "dashboard-data.json").read_text())

try:
    STAMP = subprocess.run(["date", "+%d %b %Y, %H:%M %Z"],
                           capture_output=True, text=True).stdout.strip()
except Exception:
    STAMP = ""

e = html.escape
T = D["totals"]

CSS = """
*,*::before,*::after{box-sizing:border-box}
:root{
  --ground:#F1F3F5; --surface:#FFFFFF; --sunk:#E8ECEF;
  --ink:#161B20; --muted:#5B6670; --faint:#8A949D; --line:#DBE1E6;
  --accent:#1D6FB8; --accent-soft:#E4EEF7; --on-fill:#FFFFFF;
  --good:#2F7D4F; --good-soft:#E4F0E9;
  --warn:#B07012; --warn-soft:#F7EEDF;
  --crit:#B03A2E; --crit-soft:#F7E6E3;
  --sans:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  --mono:ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace;
}
@media (prefers-color-scheme:dark){
  :root:not([data-theme="light"]){
    --ground:#0F1316; --surface:#161B20; --sunk:#1D242A;
    --ink:#E9EDF0; --muted:#8D98A3; --faint:#6B757E; --line:#252C33;
    --accent:#3E8CBF; --accent-soft:#17262F; --on-fill:#0F1316;
    --good:#49A86E; --good-soft:#15241B;
    --warn:#C2842E; --warn-soft:#241C10;
    --crit:#CC5544; --crit-soft:#251512;
  }
}
:root[data-theme="dark"]{
  --ground:#0F1316; --surface:#161B20; --sunk:#1D242A;
  --ink:#E9EDF0; --muted:#8D98A3; --faint:#6B757E; --line:#252C33;
  --accent:#3E8CBF; --accent-soft:#17262F; --on-fill:#0F1316;
  --good:#49A86E; --good-soft:#15241B;
  --warn:#C2842E; --warn-soft:#241C10;
  --crit:#CC5544; --crit-soft:#251512;
}
body{margin:0;background:var(--ground);color:var(--ink);font-family:var(--sans);
  font-size:15px;line-height:1.55;-webkit-font-smoothing:antialiased}
.wrap{max-width:1080px;margin:0 auto;padding:40px 24px 72px;
  display:flex;flex-direction:column;gap:40px}
a{color:var(--accent)}
h1,h2,h3{text-wrap:balance;margin:0}
h1{font-size:30px;line-height:1.15;letter-spacing:-.02em;font-weight:650}
h2{font-size:17px;letter-spacing:-.01em;font-weight:620}
.eyebrow{font-family:var(--mono);font-size:11px;letter-spacing:.09em;
  text-transform:uppercase;color:var(--faint);font-weight:500}
.num{font-variant-numeric:tabular-nums}

header{display:flex;flex-wrap:wrap;gap:16px;justify-content:space-between;
  align-items:flex-end;border-bottom:1px solid var(--line);padding-bottom:20px}
header p{margin:6px 0 0;color:var(--muted);max-width:60ch}
.stamp{font-family:var(--mono);font-size:11.5px;color:var(--faint);text-align:right}

section{display:flex;flex-direction:column;gap:14px}
.shead{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}
.shead p{margin:0;color:var(--muted);font-size:13.5px}

.tiles{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(190px,1fr))}
.tile{background:var(--surface);border:1px solid var(--line);border-radius:6px;
  padding:16px 18px;display:flex;flex-direction:column;gap:5px}
.tile .v{font-size:30px;font-weight:640;letter-spacing:-.025em;line-height:1}
.tile .v small{font-size:15px;font-weight:500;color:var(--faint);letter-spacing:0}
.tile .k{font-size:13px;color:var(--muted)}
.tile.is-warn{border-left:3px solid var(--warn)}
.tile.is-crit{border-left:3px solid var(--crit)}
.tile.is-good{border-left:3px solid var(--good)}

table{width:100%;border-collapse:collapse;font-size:13.5px}
.scroll{overflow-x:auto;background:var(--surface);border:1px solid var(--line);
  border-radius:6px}
th{text-align:left;font-family:var(--mono);font-size:10.5px;letter-spacing:.07em;
  text-transform:uppercase;color:var(--faint);font-weight:500;
  padding:11px 14px;border-bottom:1px solid var(--line);white-space:nowrap}
td{padding:11px 14px;border-bottom:1px solid var(--line);vertical-align:middle}
tr:last-child td{border-bottom:none}
tbody tr:hover{background:var(--sunk)}
.uc-id{font-family:var(--mono);font-size:12px;color:var(--muted);font-weight:600}
.uc-name{font-weight:560}
.uc-sum{color:var(--muted);font-size:12.5px;margin-top:2px;max-width:52ch}

.pill{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;
  font-weight:560;padding:2.5px 8px;border-radius:999px;white-space:nowrap}
.pill::before{content:"";width:5px;height:5px;border-radius:50%;background:currentColor}
.p-good{color:var(--good);background:var(--good-soft)}
.p-warn{color:var(--warn);background:var(--warn-soft)}
.p-crit{color:var(--crit);background:var(--crit-soft)}
.chip{display:inline-block;font-size:11.5px;color:var(--muted);background:var(--sunk);
  border-radius:4px;padding:2px 7px;margin:1px 3px 1px 0;white-space:nowrap}

.meter{display:flex;align-items:center;gap:9px}
.track{flex:1;min-width:70px;height:7px;background:var(--sunk);border-radius:4px;overflow:hidden}
.fill{height:100%;border-radius:4px;background:var(--accent)}
.fill.low{background:var(--warn)}
.fill.none{background:var(--crit)}
.mval{font-family:var(--mono);font-size:11.5px;color:var(--muted);min-width:38px;
  text-align:right;font-variant-numeric:tabular-nums}

.bars{display:flex;flex-direction:column;gap:7px;background:var(--surface);
  border:1px solid var(--line);border-radius:6px;padding:16px 18px}
.bar{display:grid;grid-template-columns:100px 1fr 26px;align-items:center;gap:10px}
.bar .nm{font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bar .tr{height:14px;background:var(--sunk);border-radius:3px;overflow:hidden}
.bar .fl{height:100%;background:var(--accent);border-radius:0 3px 3px 0;
  transition:opacity .12s}
.bar .fl.heavy{background:var(--crit)}
.bar:hover .fl{opacity:.82}
.bar .n{font-family:var(--mono);font-size:12px;color:var(--muted);text-align:right;
  font-variant-numeric:tabular-nums}

.cols{display:grid;gap:20px;grid-template-columns:repeat(auto-fit,minmax(330px,1fr))}
.note{background:var(--surface);border:1px solid var(--line);border-left:3px solid var(--crit);
  border-radius:6px;padding:16px 18px;font-size:13.5px}
.note h3{font-size:14px;margin-bottom:6px}
.note ul{margin:8px 0 0;padding-left:18px;color:var(--muted)}
.note li{margin:4px 0}
.note.info{border-left-color:var(--accent)}

.model{background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:18px}
.wbar{display:flex;height:26px;border-radius:4px;overflow:hidden;gap:2px;margin:12px 0 10px}
.wseg{display:flex;align-items:center;justify-content:center;font-size:11.5px;
  font-weight:600;color:var(--on-fill)}
.legend{display:flex;flex-wrap:wrap;gap:14px;font-size:12.5px;color:var(--muted)}
.legend span{display:inline-flex;align-items:center;gap:6px}
.legend i{width:9px;height:9px;border-radius:2px;display:inline-block}

footer{border-top:1px solid var(--line);padding-top:18px;color:var(--faint);font-size:12.5px}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:3px}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
"""


def pill(cls, text):
    return f'<span class="pill {cls}">{e(text)}</span>'


# ---- readiness tiles ----
claimed, orphan = T["claimed"], T["orphaned"]
res, slots = T["resolved"], T["member_slots"]
conf_teams = sorted({c["team"] for c in D["conflicts"]})

tiles = f"""
<div class="tiles">
  <div class="tile {'is-crit' if orphan else 'is-good'}">
    <div class="v num">{claimed}<small> / {T['usecases']}</small></div>
    <div class="k">Use cases claimed</div>
  </div>
  <div class="tile {'is-crit' if res < slots * .5 else 'is-warn' if res < slots else 'is-good'}">
    <div class="v num">{res}<small> / {slots}</small></div>
    <div class="k">Members with a GitHub username</div>
  </div>
  <div class="tile {'is-warn' if conf_teams else 'is-good'}">
    <div class="v num">{len(conf_teams)}</div>
    <div class="k">Teams with a judging conflict</div>
  </div>
  <div class="tile">
    <div class="v num">{D['bot_activity']}</div>
    <div class="k">Bot PRs excluded from scoring</div>
  </div>
</div>"""

# ---- coverage ----
rows = []
for c in D["coverage"]:
    if c["teams"]:
        state = pill("p-good", f"{len(c['teams'])} team" + ("s" if len(c["teams"]) > 1 else ""))
        who = " ".join(f'<span class="chip">{e(t)}</span>' for t in c["teams"])
    else:
        state = pill("p-warn", "Unclaimed")
        who = '<span style="color:var(--faint);font-size:12.5px">—</span>'
    smes = " ".join(f'<span class="chip">{e(s)}</span>' for s in c["smes"])
    rows.append(f"""<tr>
  <td class="uc-id">{e(c['id'])}</td>
  <td><div class="uc-name">{e(c['name'])}</div><div class="uc-sum">{e(c['summary'])}</div></td>
  <td>{smes}</td><td>{state}</td><td>{who}</td></tr>""")
coverage = f"""<div class="scroll"><table>
<thead><tr><th>ID</th><th>Use case</th><th>SME panel</th><th>Status</th><th>Teams</th></tr></thead>
<tbody>{''.join(rows)}</tbody></table></div>"""

# ---- teams ----
trows = []
for t in sorted(D["teams"], key=lambda x: (-x["resolved"] / max(x["size"], 1), x["name"])):
    pct = round(100 * t["resolved"] / t["size"]) if t["size"] else 0
    cls = "fill" + (" none" if pct == 0 else " low" if pct < 60 else "")
    uc = e(str(t["usecase"])) if t["usecase"] else '<span class="pill p-warn">Not chosen</span>'
    gap = ", ".join(t["unresolved_names"]) or "—"
    flag = ' <span class="pill p-crit">conflict</span>' if t["slug"] in conf_teams else ""
    trows.append(f"""<tr>
  <td><strong>{e(t['name'])}</strong>{flag}<div class="uc-sum">lead: {e(t['lead'])}</div></td>
  <td>{uc}</td>
  <td><div class="meter"><div class="track"><div class="{cls}" style="width:{pct}%"></div></div>
      <span class="mval">{t['resolved']}/{t['size']}</span></div></td>
  <td class="uc-sum" style="max-width:34ch">{e(gap)}</td>
  <td class="num" style="font-family:var(--mono);font-size:12px">{t['commits']}</td></tr>""")
teams_tbl = f"""<div class="scroll"><table>
<thead><tr><th>Team</th><th>Use case</th><th>Roster resolved</th>
<th>Missing usernames</th><th>Commits</th></tr></thead>
<tbody>{''.join(trows)}</tbody></table></div>"""

# ---- SME load ----
mx = max(n for _, n in D["sme_load"]) or 1
bars = "".join(
    f"""<div class="bar"><div class="nm">{e(s)}</div>
    <div class="tr"><div class="fl{' heavy' if n >= 5 else ''}" style="width:{round(100*n/mx)}%"
      title="{e(s)}: {n} panels"></div></div>
    <div class="n">{n}</div></div>""" for s, n in D["sme_load"])

# ---- conflicts ----
if D["conflicts"]:
    by = {}
    for c in D["conflicts"]:
        by.setdefault((c["sme"], c["team"]), []).append(c["usecase"])
    items = "".join(
        f"<li><strong>{e(sme)}</strong> judges {e(', '.join(sorted(set(u))))} "
        f"and is a member of <strong>{e(team)}</strong></li>"
        for (sme, team), u in sorted(by.items()))
    conflicts = f"""<div class="note"><h3>Judging conflicts to resolve</h3>
    <p style="margin:0;color:var(--muted)">Flagged where a panelist sits on a team that could
    claim a use case they judge. Recuse the panelist, or bar the team from those use cases.</p>
    <ul>{items}</ul></div>"""
else:
    conflicts = '<div class="note info"><h3>No judging conflicts detected</h3></div>'

HTML = f"""<title>HCM Hackathon — Control Tower</title>
<style>{CSS}</style>
<div class="wrap">
<header>
  <div>
    <div class="eyebrow">eGov · HCM Hackathon</div>
    <h1>Control tower</h1>
    <p>Readiness, use-case coverage and judging load across {T['teams']} teams
       and {T['usecases']} use cases. Standings appear here once scoring opens.</p>
  </div>
  <div class="stamp">generated {e(STAMP)}<br>{e(D['repo'])}</div>
</header>

<section>
  <div class="shead"><h2>Readiness</h2>
    <p>What has to be true before any ranking means anything.</p></div>
  {tiles}
</section>

<section>
  <div class="shead"><h2>Use-case coverage</h2>
    <p>Several teams may claim the same use case. Unclaimed cases need a team or need dropping.</p></div>
  {coverage}
</section>

<section>
  <div class="shead"><h2>Teams</h2>
    <p>A member with no GitHub username cannot be attributed — their team looks idle.</p></div>
  {teams_tbl}
</section>

<div class="cols">
  <section>
    <div class="shead"><h2>Judging load</h2><p>Panels per SME.</p></div>
    <div class="bars">{bars}</div>
  </section>
  <section>
    <div class="shead"><h2>Conflicts</h2></div>
    {conflicts}
  </section>
</div>

<section>
  <div class="shead"><h2>Proposed scoring</h2>
    <p>Not yet agreed — publish the final weighting before teams start building.</p></div>
  <div class="model">
    <p style="margin:0;color:var(--muted);font-size:13.5px">Score within a use case first,
    where the panel can compare like with like. A cross-panel then compares the per-use-case
    winners for the overall prize.</p>
    <div class="wbar">
      <div class="wseg" style="flex:70;background:var(--accent)">SME rubric 70%</div>
      <div class="wseg" style="flex:20;background:var(--good)">Delivery 20%</div>
      <div class="wseg" style="flex:10;background:var(--warn)">Demo &amp; peer 10%</div>
    </div>
    <div class="legend">
      <span><i style="background:var(--accent)"></i>Problem fit, technical depth, path to adoption</span>
      <span><i style="background:var(--good)"></i>Surviving code, review participation — per capita</span>
      <span><i style="background:var(--warn)"></i>Demo clarity and cross-team votes</span>
    </div>
  </div>
</section>

<footer>Regenerate with <code>hackathon/scripts/build_dashboard.py</code> then
<code>render_dashboard.py</code>. Roster and claims are edited by PR in
<code>hackathon/teams.yml</code>.</footer>
</div>"""

out = HACK / "dashboard.html"
out.write_text(HTML)
print(f"wrote {out.relative_to(ROOT)}  ({len(HTML)} bytes)")
