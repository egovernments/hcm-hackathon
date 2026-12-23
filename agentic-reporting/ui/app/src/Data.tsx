import { useEffect, useMemo, useState } from "react";
import { BarChart, Search } from "lucide-react";
import { DataExplorer, forCampaignType, forRoleModel, build, baseMeasure, TIME, type Ask, type Query as DQ } from "./atlas/index";
import { Icon } from "./atlas/Icon";
import { getJson, low, runSection, usePack, usePref } from "./lib";
import { newSpec, scopeNow, useApp, type App } from "./store";
import type { Pack, Query, Section } from "./types";
import { areaFilter, areaLabel, campFor, measure as gMeasure, mLabel, newAsk, OFTEN } from "./guide/ask.ts";
import { fill } from "./guide/strings.ts";
import { find } from "./guide/find.ts";
import { reasonName } from "./frame/words.mjs";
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
/** Things and numbers together: what fits best sets the bar for both, so a loose match never stands beside a good one. */
function look<E extends { label: string; plain: string }, N extends { key: string; label: string; plain: string }>(q: string, things: E[], nums: N[], more: (k: string) => string) {
  const a = find(q, things, (x) => x.label, (x) => x.plain), b = find(q, nums, (x) => x.label + " " + more(x.key), (x) => x.plain), top = Math.max(a[0]?.n ?? 0, b[0]?.n ?? 0) - 1e-9;
  return { things: a.filter((r) => r.n >= top).map((r) => r.x), nums: b.filter((r) => r.n >= top).slice(0, 12).map((r) => r.x) };
}
export default function DataPage({ thing }: { thing: string }) {
  const app = useApp(), pack = usePack(), c = g.ctx.value, area = g.home.value, campaign = c ? campFor(c, area) : pack.campaigns[0]?.name ?? "", type = pack.campaigns.find((x) => x.name === campaign)?.type;
  const say = g.s.value.dataPage, phone = matchMedia("(max-width: 860px)").matches, [pref, setView] = usePref<"map" | "list" | "">("cr.dataAs", ""), view = pref || "list", [tech, setTech] = usePref("cr.tech", false), [q, setQ] = useState(""), [src, setSrc] = useState<[any, any] | null>(null), [err, setErr] = useState(false);
  useEffect(() => { raw ??= Promise.all([getJson("/lens/api/campaign"), getJson("/studio/catalogue")]); raw.then(setSrc, () => { raw = null; setErr(true); }); }, []);
  const ask = useMemo(() => (app.share && campaign && app.me ? asker(app, pack, campaign) : undefined), [app.share, app.role, app.me?.id, campaign, pack]);
  const m = useMemo(() => { const x = src && forCampaignType(forRoleModel(build(src[0], src[1]), app.role), type); if (!x) return x;
    // The names people see everywhere else: a reason is called the same here as in the reports.
    return { ...x, measures: Object.fromEntries(Object.entries(x.measures).map(([k, y]) => [k, { ...y, label: g.s.value.measures[k]?.[0] ?? reasonName(k, g.lang.value) ?? y.label }])) }; }, [src, app.role, type, g.lang.value]);
  const [first, setFirst] = useState<string>();
  /** Choosing something else ends the search. Closing a thing that was found goes back to what was found, on the same line. */
  const pick = (k?: string) => { if (k) setQ(""); else if (q && thing) { const id = "found-" + (first ?? thing); setTimeout(() => document.getElementById(id)?.focus(), 60); } setFirst(undefined); location.hash = "/data" + (k ? "/" + k : ""); if (phone) scrollTo(0, 0); };
  const open = (k: string, num?: string) => { setFirst(num); location.hash = "/data/" + k; if (phone) scrollTo(0, 0); setTimeout(() => document.querySelector<HTMLElement>(".atlas-data aside .close")?.focus(), 60); };
  const at = (k: string) => { const x = c && gMeasure(c.m, k); return x && area && areaFilter(c!.m, x.dims, area) ? area : null; };
  const answer = (k: string, by?: string, v?: "map") => {
    // Every number opens as an answer. The few that Ask doesn't offer go straight into a report instead.
    if (c && gMeasure(c.m, k)) return g.askTurn(newAsk(c, k, at(k), by ? { by: by === TIME ? "day" : by } : {}), undefined, v); report(k);
  };
  const areaName = app.me?.area?.label ?? (area ? area.value : "all areas");
  /** Up to three numbers a thing can give, the ones asked most first. Only what this person may ask is in `m` and in Ask. */
  const answers = (k: string) => !m || !c ? [] : Object.values(m.measures).filter((x) => x.now && x.entity === k && gMeasure(c.m, x.key)).map((x) => ({ x, at: (OFTEN.indexOf(x.key) + 99) % 99 })).sort((a, b) => a.at - b.at).slice(0, 3).map(({ x }) => ({ key: x.key, label: mLabel(c, gMeasure(c.m, x.key)!) }));
  const report = (k: string) => { const x = pack.measures.get(k); if (x) g.bridge.add([{ id: k, title: x.label, note: "", show: "kpi", query: { kind: "value", measure: k } }], areaName, campaign, null); };
  const found = q.trim() && m && !thing ? look(q, m.entities, Object.values(m.measures).filter((x) => x.now && m.byKey[x.entity]), (k) => { const x = c && gMeasure(c.m, k); return x ? `${mLabel(c!, x)} ${x.label} ${x.synonyms.join(" ")} ${c!.s.words[k] ?? ""}` : ""; }) : null;
  const other = pack.campaigns.map((x) => x.name).find((x) => x !== campaign);
  return <div className={"data as-" + (found ? "found" : view) + (thing ? " has-thing" : "")}>
    <header className="data-top"><div><h1>{say.title}</h1><p><b>{campaign}</b>, {c ? areaLabel(c, area) : areaName}.{other && !area && <> <button className="link" onClick={() => { g.campaign.value = other; }}>{fill(say.switch, { c: other })}</button></>}</p></div>
      <div className="data-tools"><label className="find"><Search size={17} aria-hidden="true" /><input type="search" value={q} placeholder={say.find} aria-label={say.findLabel} onChange={(x) => { setQ(x.target.value); if (thing) { setFirst(undefined); location.hash = "/data"; } }} /></label>
        <div className="seg" role="group" aria-label={say.showAs}><button aria-pressed={view === "list"} onClick={() => setView("list")}>{say.list}</button><button aria-pressed={view === "map"} onClick={() => setView("map")}>{say.map}</button></div>
        {(tech || app.role === "analyst") && <label className="tech-switch"><input type="checkbox" checked={tech} onChange={(x) => setTech(x.target.checked)} /> {say.tech}</label>}</div></header>
    {found ? <div className="data-found"><section><h2>{fill(say.found, { q: q.trim() })}</h2>{!found.things.length && !found.nums.length && <p className="hint">{fill(say.none, { q: q.trim() })}</p>}
      <ul>{found.things.map((x) => <li key={x.key}><button id={"found-" + x.key} onClick={() => open(x.key)}><Icon name={x.icon} size={20} /><span><b>{x.label}</b><small>{x.plain}{x.now ? "" : ". Not connected yet"}</small></span></button></li>)}
        {found.nums.map((x) => <li key={x.key}><button id={"found-" + x.key} onClick={() => open(x.entity, x.key)}><BarChart size={20} aria-hidden="true" /><span><b>{x.label}</b><small>{x.plain.replace(/\.$/, "")}. {fill(say.part, { x: low(m!.byKey[x.entity].label) })}.</small></span></button></li>)}</ul></section></div>
      : src && m ? <DataExplorer pack={src[0]} catalogue={src[1]} campaign={{ name: campaign, type }} role={app.role} ask={ask} first={first} selected={thing || undefined} onSelect={pick} view={view} detail={tech} say={say} answers={answers}
        onMeasure={answer} onReport={(k) => g.bridge.template(k, null, campaign)} onStartReport={(k) => { const b = baseMeasure(m, k); if (b) report(b.key); }}
        onMap={(k) => { const b = baseMeasure(m, k), x = c && b && gMeasure(c.m, b.key), by = x && ["facility", "ward"].find((d) => x.dims.includes(d)); if (b && by) answer(b.key, by, "map"); }} />
      : err ? <p className="boot" role="alert">{say.down}</p> : <div className="gz-wait" role="status"><span className="visually-hidden">{say.drawing}</span>{[0, 1, 2, 3, 4, 5].map((i) => <i key={i} />)}</div>}
  </div>;
}
