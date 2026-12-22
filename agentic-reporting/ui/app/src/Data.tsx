import { useEffect, useMemo, useState } from "react";
import { BarChart, Search } from "lucide-react";
import { DataExplorer, forCampaignType, forRoleModel, build, baseMeasure, TIME, type Ask, type Query as DQ } from "./atlas/index";
import { Icon } from "./atlas/Icon";
import { getJson, low, runSection, usePack, usePref } from "./lib";
import { newSpec, scopeNow, useApp, type App } from "./store";
import type { Pack, Query, Section } from "./types";
import { areaFilter, campFor, measure as gMeasure, newAsk } from "./guide/ask.ts";
import * as g from "./guide/store.ts";

/* What the campaign recorded. The map, list and pages are Atlas's (src/atlas); this file gives them the campaign, the person's
   own area, and somewhere to go: an answer in Ask, a ready-made report, or a part in the editor. */
const small = (n: unknown) => typeof n === "number" && n > 0 && n < 10;
/** Questions asked in the same moment go to the sharing service together. It adds the role's area, so nothing wider is ever read. */
function asker(app: App, pack: Pack, campaign: string): Ask {
  const partner = app.role === "partner"; let lot: { q: DQ; ok: (r: { rows: string[][] }) => void; no: (e: Error) => void }[] = [];
  const send = async () => {
    const now = lot; lot = [];
    try {
      const s = await scopeNow(app, newSpec({ campaign, audience: partner ? "partner" : "internal", filters: [{ dimension: "campaign", op: "eq", value: campaign }], sections: now.map((x, i) => ({ id: "q" + i, title: "q" + i, note: "", show: x.q.kind === "rows" ? "table" : x.q.kind === "value" ? "kpi" : "bar", query: x.q as Query }) as Section) }));
      now.forEach(async (x, i) => {
        const sec = s.sections.find((y) => y.id === "q" + i); if (!sec) return x.no(new Error("Not open to this role"));
        try {
          const r = (await runSection(pack, sec.query, s.filters)).result; if (!r?.ok) return x.no(new Error("No answer"));
          const rows = x.q.kind === "rows" ? r.rows : r.rows.filter((row) => !(partner && small(row.at(-1))));
          x.q.kind === "value" && !rows.length ? x.no(new Error("Too few to show")) : x.ok({ rows: rows.map((row) => row.map((v) => (v === null ? "" : String(v)))) });
        } catch (e) { x.no(e as Error); }
      });
    } catch (e) { now.forEach((x) => x.no(e as Error)); }
  };
  return (q) => new Promise((ok, no) => { if (!lot.length) setTimeout(send, 15); lot.push({ q, ok, no }); });
}

let raw: Promise<[any, any]> | null = null;
export default function DataPage({ thing }: { thing: string }) {
  const app = useApp(), pack = usePack(), c = g.ctx.value, area = g.home.value, campaign = c ? campFor(c, area) : pack.campaigns[0]?.name ?? "", type = pack.campaigns.find((x) => x.name === campaign)?.type;
  const phone = matchMedia("(max-width: 860px)").matches, [pref, setView] = usePref<"map" | "list" | "">("cr.dataView", ""), view = pref || (phone ? "list" : "map"), [tech, setTech] = usePref("cr.tech", false), [q, setQ] = useState(""), [src, setSrc] = useState<[any, any] | null>(null), [err, setErr] = useState(false);
  useEffect(() => { raw ??= Promise.all([getJson("/lens/api/campaign"), getJson("/studio/catalogue")]); raw.then(setSrc, () => { raw = null; setErr(true); }); }, []);
  const ask = useMemo(() => (app.share && campaign && app.me ? asker(app, pack, campaign) : undefined), [app.share, app.role, app.me?.id, campaign, pack]);
  const m = useMemo(() => src && forCampaignType(forRoleModel(build(src[0], src[1]), app.role), type), [src, app.role, type]);
  const pick = (k?: string) => { setQ(""); location.hash = "/data" + (k ? "/" + k : ""); if (phone) scrollTo(0, 0); };
  const at = (k: string) => { const x = c && gMeasure(c.m, k); return x && area && areaFilter(c!.m, x.dims, area) ? area : null; };
  const answer = (k: string, by?: string, v?: "map") => {
    // Every number opens as an answer. The few that Ask doesn't offer go straight into a report instead.
    if (c && gMeasure(c.m, k)) return g.askTurn(newAsk(c, k, at(k), by ? { by: by === TIME ? "day" : by } : {}), undefined, v); report(k);
  };
  const areaName = app.me?.area?.label ?? (area ? area.value : "all areas");
  const report = (k: string) => { const x = pack.measures.get(k); if (x) g.bridge.add([{ id: k, title: x.label, note: "", show: "kpi", query: { kind: "value", measure: k } }], areaName, campaign, null); };
  const n = q.trim().toLowerCase(), hit = (t: string) => n.split(/\s+/).every((w) => t.toLowerCase().includes(w));
  const found = n && m ? { things: m.entities.filter((x) => hit(x.label + " " + x.plain)), nums: Object.values(m.measures).filter((x) => x.now && m.byKey[x.entity] && hit(x.label + " " + x.plain)).slice(0, 12) } : null;
  const other = pack.campaigns.map((x) => x.name).find((x) => x !== campaign);
  return <div className={"data" + (thing ? " has-thing" : "")}>
    <header className="data-top"><div><h1>What the campaign recorded</h1><p><b>{campaign}</b>, {areaName}.{other && !area && <> <button className="link" onClick={() => { g.campaign.value = other; }}>Switch to {other}</button></>} Choose one to see what it can tell you.</p></div>
      <div className="data-tools"><label className="find"><Search size={17} aria-hidden="true" /><input type="search" value={q} placeholder="Find, such as refused" aria-label="Find something recorded" onChange={(x) => setQ(x.target.value)} /></label>
        <div className="seg" role="group" aria-label="Show as"><button aria-pressed={view === "map"} onClick={() => setView("map")}>Map</button><button aria-pressed={view === "list"} onClick={() => setView("list")}>List</button></div>
        <label className="tech-switch"><input type="checkbox" checked={tech} onChange={(x) => setTech(x.target.checked)} /> Technical details</label></div></header>
    {found ? <div className="data-found"><section><h2>Found for "{q.trim()}"</h2>{!found.things.length && !found.nums.length && <p className="hint">Nothing recorded matches that. Try one word, such as stock.</p>}
      <ul>{found.things.map((x) => <li key={x.key}><button onClick={() => pick(x.key)}><Icon name={x.icon} size={20} /><span><b>{x.label}</b><small>{x.plain}{x.now ? "" : ". Not connected yet"}</small></span></button></li>)}
        {found.nums.map((x) => <li key={x.key}><button onClick={() => pick(x.entity)}><BarChart size={20} aria-hidden="true" /><span><b>{x.label}</b><small>{x.plain.replace(/\.$/, "")}. Part of {low(m!.byKey[x.entity].label)}.</small></span></button></li>)}</ul></section></div>
      : src && m ? <DataExplorer pack={src[0]} catalogue={src[1]} campaign={{ name: campaign, type }} role={app.role} ask={ask} selected={thing || undefined} onSelect={pick} view={view} detail={tech}
        onMeasure={answer} onReport={(k) => g.bridge.template(k, null, campaign)} onStartReport={(k) => { const b = baseMeasure(m, k); if (b) report(b.key); }}
        onMap={(k) => { const b = baseMeasure(m, k), x = c && b && gMeasure(c.m, b.key), by = x && ["facility", "ward"].find((d) => x.dims.includes(d)); if (b && by) answer(b.key, by, "map"); }} />
      : <p className="boot">{err ? "The data service did not answer. Try again in a moment." : "Drawing the map…"}</p>}
  </div>;
}
