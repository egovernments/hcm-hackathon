import { where } from "./mine.ts";
import { inHouse } from "./access";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "./icons";
import { cap, day, fmt, forAudience, low, runSection, usePack, whenOrder } from "./lib";
import { Page, Thumb } from "./Page";
import { Choices, Dialog, Slot } from "./Popover";
import { countWords, decideTemplate, submitTemplate, teamTemplates, fromReport, listSaved, reportsFor, newSpec, removeSaved, withCampaign, useApp, useScoped, type Saved } from "./store";
import { campaign as activeCampaign } from "./guide/store.ts";
import type { Report, Spec } from "./types";

const TYPES: Record<string, string> = { SMC: "malaria medicine (SMC)", ITN: "bed nets", IRS: "spraying (IRS)" };
const WHO: Record<string, string> = { national: "national teams", state: "state teams", district: "district teams", supervisor: "supervisors", partner: "partners", analyst: "data analysts" };
const WHEN: Record<string, string> = { daily: "every day", "end of cycle": "at the end of a cycle", after: "after the campaign" };
/** Where a report is when the sharing service did not take it. */
const here = () => (where.value === "account" ? "Saved in your account" : "Saved in this browser only");
const STATUS: Record<string, string> = { draft: "Not approved yet. ", unofficial: "Not approved. ", pending: "Waiting for approval. ", changes_requested: "Sent back for changes. ", official: "Approved. " };
const and = (a: string[]) => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a.at(-1);

export function Gallery({ onUse, onOpen, onDraft, draft }: { onUse: (s: Spec) => void; onOpen: (s: Saved) => void; onDraft: () => void; draft: Spec | null }) {
  const pack = usePack(), app = useApp();
  const [who, setWho] = useState("any"), [when, setWhen] = useState("any"), camp = activeCampaign.value, setCampaign = (v: string) => { activeCampaign.value = v; };
  const campaign = pack.campaigns.some((c) => c.name === camp) ? camp : pack.campaigns[0]?.name ?? "", type = pack.campaigns.find((c) => c.name === campaign)?.type ?? "any";
  const [look, setLook] = useState<Report | null>(null), [saved, setSaved] = useState<Saved[]>([]), [gone, setGone] = useState<Saved | null>(null);
  const [team, setTeam] = useState<{ waiting: Saved[]; approved: Saved[] }>({ waiting: [], approved: [] }), load = () => { listSaved(app).then(setSaved).catch(() => setSaved([])); teamTemplates(app).then(setTeam).catch(() => {}); };
  useEffect(load, [app.role, app.share, app.me]);
  const act = async (f: () => Promise<unknown>, done: string) => { try { await f(); app.toast(done); } catch (e: any) { app.toast(e.message); } load(); };
  const fits = (r: Report) => (who === "any" || !r.for.length || r.for.includes(who)) && (when === "any" || r.when === when) && (type === "any" || !r.campaignTypes.length || r.campaignTypes.includes(type));
  const mine = (r: Report) => r.for.includes(app.role) ? 0 : 1;
  const specs = useMemo(() => new Map(pack.reports.map((r) => [r.key, fromReport(pack, r, campaign)])), [pack, campaign]);
  const list = useMemo(() => reportsFor(pack, app.role, campaign).list.filter(fits).sort((a, b) => Number(a.when === "daily") - Number(b.when === "daily") || mine(a) - mine(b)), [pack, who, when, campaign, app.role, specs]), full = list.filter((r) => !specs.get(r.key)!.missing?.length).length;
  const [all, setAll] = useState(false), first = list.filter((r) => r.when !== "daily" && r.for.includes(app.role)).concat(list.filter((r) => r.when !== "daily" && !r.for.includes(app.role))).slice(0, 6), days = list.filter((r) => r.when === "daily");
  const ready = (r: Report) => <Card key={r.key} title={r.title} question={r.answers} spec={specs.get(r.key)!} onLook={() => setLook(r)} action="Use this report" onUse={() => onUse(specs.get(r.key)!)}
    meta={r.for.length ? `For ${and(r.for.map((f) => WHO[f] ?? f))}` : ""} partial={specs.get(r.key)!.missing?.length} />;
  const waiting = pack.waiting.filter(fits);
  const opt = (vals: string[], names: Record<string, string>, any: string) => [{ key: "any", label: cap(any) }, ...vals.map((v) => ({ key: v, label: cap(names[v] ?? v) }))];
  const whos = Object.keys(WHO).filter((w) => [...pack.reports, ...pack.waiting].some((r) => r.for.includes(w))), types = [...new Set([...pack.reports, ...pack.waiting].flatMap((r) => r.campaignTypes))], whens = whenOrder.filter((w) => [...pack.reports, ...pack.waiting].some((r) => r.when === w));
  const mineShelf = saved.length > 0 && <section className="shelf mine" key="mine"><h2>Yours</h2><div className="sheets">
      {saved.map((s) => <Card key={s.id} title={s.title} question={s.title} label={s.template ? "Your template" : `Version ${s.version}`} more={s.template && s.where === "service" && ["draft", "changes_requested", "unofficial"].includes(s.status ?? "draft") && app.me?.can?.["template.submit"] ? <button className="btn small" onClick={() => act(() => submitTemplate(app, s.id), "Sent for approval. A state or national manager decides.")}>Ask for approval</button> : null}
        meta={`${s.template ? (STATUS[s.status ?? ""] ?? "") : ""}${s.where === "browser" ? here() : "Saved for sharing"}, ${s.updatedAt ? day(s.updatedAt) : ""}`} spec={s.spec} onLook={() => s.template ? onUse({ ...s.spec, id: "" }) : onOpen(s)} action={s.template ? "Use this report" : "Open"} onUse={() => s.template ? onUse({ ...s.spec, id: "" }) : onOpen(s)} onRemove={s.right === undefined || s.right === "own" ? () => setGone(s) : undefined} />)}
    </div></section>;
  const waits = team.waiting.length > 0 && <section className="shelf" key="wait"><h2>Waiting for your approval</h2><div className="sheets">
      {team.waiting.map((s) => <Card key={s.id} title={s.title} question={s.title} label="Template" meta={`From ${s.owner ?? "a colleague"}. Others can use it once you approve.`} spec={s.spec} onLook={() => onUse({ ...s.spec, id: "" })} action="Open it" onUse={() => onUse({ ...s.spec, id: "" })}
        more={<><button className="btn small" onClick={() => act(() => decideTemplate(app, s.id, "approve"), `Approved. "${s.title}" is now ready for others`)}>Approve</button><button className="btn small quiet" onClick={() => act(() => decideTemplate(app, s.id, "request_changes", "Please look at it again"), "Sent back with a request for changes")}>Send back</button></>} />)}</div></section>;
  const shared = team.approved.length > 0 && <section className="shelf" key="team"><h2>Templates from colleagues</h2><div className="sheets">
      {team.approved.map((s) => <Card key={s.id} title={s.title} question={s.title} label="Approved template" meta={`From ${s.owner ?? "a colleague"}`} spec={s.spec} onLook={() => onUse({ ...s.spec, id: "" })} action="Use this report" onUse={() => onUse({ ...s.spec, id: "" })} />)}</div></section>;
  return <div className="gallery frame">
    <div className="g-top">
      <h1>Pick a report and make it yours</h1>
      <p className="where"><Slot label={campaign} aria="Campaign">{(c) => <Choices value={campaign} options={pack.campaigns.map((x) => ({ key: x.name, label: x.name, plain: cap(TYPES[x.type] ?? x.type) }))} onPick={(k) => { setCampaign(k); c(); }} />}</Slot><span>{app.me?.area?.label ?? "All areas"}</span><span>Data up to {pack.asOf.lastDay ? day(pack.asOf.lastDay, true) : "a date we don't know"}</span></p>
    </div>
    {draft && <p className="carry"><span>You left <b>{draft.title}</b> unfinished. {where.value === "account" ? "It is kept in your account." : where.value === "page" ? "It ends when you close this page. Sign in to keep it." : "It is kept in this browser."}</span><button className="btn small quiet" onClick={onDraft}>Carry on</button></p>}
    {waits}
    <section className="shelf" id="ready"><h2>{all ? "All ready-made reports" : "Ready-made, after the campaign"}</h2>
      {all && <div className="g-pick"><p className="sentence big">Show reports for <Slot label={who === "any" ? "anyone" : WHO[who] ?? who} aria="Who it's for">{(c) => <Choices value={who} options={opt(whos, WHO, "anyone")} onPick={(k) => { setWho(k); c(); }} />}</Slot>, used <Slot label={when === "any" ? "at any time" : WHEN[when] ?? when} aria="When">{(c) => <Choices value={when} options={opt(whens, WHEN, "at any time")} onPick={(k) => { setWhen(k); c(); }} />}</Slot>.</p>
        <span className="count" role="status">{countWords(list.length, full)}</span></div>}
      <div className="sheets">{(all ? list.filter((r) => r.when !== "daily") : first).map(ready)}</div>
      {all && days.length > 0 && <><h2 className="second">Made for each day of the campaign</h2><p className="hint">They open on the last 3 days. You can choose any other dates, from one day to the whole campaign.</p><div className="sheets">{days.map(ready)}</div></>}
      <p className="more-row">{!all && <button className="btn" onClick={() => setAll(true)}>All {countWords(list.length, list.length)}</button>}{all && <button className="btn quiet" onClick={() => { setAll(false); setWho("any"); setWhen("any"); scrollTo(0, 0); }}>Show fewer</button>}<button className="btn quiet" onClick={() => onUse(newSpec(withCampaign(pack, type)))}>Start from an empty page</button></p>
      {import.meta.env.VITE_SUPERSET_REPORTS === "1" && inHouse && app.role !== "partner" && <p className="hint">Start from a Superset dashboard: <a href={(import.meta.env.VITE_SUPERSET_URL ?? "http://127.0.0.1:8517") + "/dashboard/list/"} target="_blank" rel="noopener">open one</a> and press Make a report, top right. Only the administrator can sign in there for now.</p>}
    </section>
    {mineShelf}{shared}
    {!list.length && <p className="hint">No report fits both choices. Widen one of them, or start from an empty page.</p>}
    {all && waiting.length > 0 && <section className="shelf"><h2>Waiting for data</h2><p className="hint">Known reports that this data can't fill yet. They will move up here on their own when it can.</p>
      <ul className="waiting">{waiting.map((r) => <li key={r.key}><b>{r.title}</b><span>{r.answers}</span><small>{[...new Set(r.sections.map((s) => s.needs).filter(Boolean))][0] ? `Needs: ${low(String([...new Set(r.sections.map((s) => s.needs).filter(Boolean))][0]))}` : "Needs data that isn't loaded"}</small></li>)}</ul></section>}
    {look && <Look r={look} spec={specs.get(look.key)!} onClose={() => setLook(null)} onUse={() => onUse(specs.get(look.key)!)} />}
    {gone && <Dialog title={`Delete "${gone.title}"?`} size="small" onClose={() => setGone(null)} foot={<><button className="btn quiet" onClick={() => setGone(null)}>Keep it</button><button className="btn" onClick={async () => { await removeSaved(app, gone).catch((e) => app.toast(e.message)); setGone(null); load(); }}>Delete</button></>}><p>This removes your report and its earlier versions. Reports it was made from are not touched.</p></Dialog>}
  </div>;
}
function Card({ title, question, meta, spec, onLook, onUse, action, partial, onRemove, more, label }: { more?: ReactNode; label?: string; title: string; question: string; meta: string; spec: Spec; onLook: () => void; onUse: () => void; action: string; partial?: number; onRemove?: () => void }) {
  const app = useApp(), scoped = useScoped(app, spec), box = useRef<HTMLButtonElement>(null), [wide, setWide] = useState(0);
  // The page fills the card, whatever the card's width.
  useLayoutEffect(() => { const e = box.current!, o = new ResizeObserver(() => setWide(Math.round(e.clientWidth))); o.observe(e); setWide(Math.round(e.clientWidth)); return () => o.disconnect(); }, []);
  return <article className="card" data-audience={spec.audience}>
    <button ref={box} className="card-look" onClick={onLook} aria-label={`Look at ${title}`}>{wide > 0 && <Thumb spec={spec} scoped={scoped?.spec} width={wide} />}</button>
    <div className="card-say"><h3>{question || title}</h3><p>{label ?? (question ? title : "")}{spec.campaign && question ? `, ${spec.campaign}` : ""}</p><small>{meta}{!!partial && <><br />{partial} more {partial === 1 ? "part is" : "parts are"} waiting for data</>}</small></div>
    <div className="card-act"><button className="btn small" onClick={onUse}>{action}</button>{more}{onRemove && <button className="icon-btn tiny" aria-label={`Delete ${title}`} onClick={onRemove}><Icon n="trash" s={16} /></button>}</div>
  </article>;
}
function Look({ r, spec, onClose, onUse }: { r: Report; spec: Spec; onClose: () => void; onUse: () => void }) {
  const app = useApp(), scoped = useScoped(app, spec), w = Math.min(innerWidth - 60, 860), g = spec.orientation === "landscape" ? 1123 : 794;
  return <Dialog title={r.answers || r.title} size="look" onClose={onClose} foot={<><span className="hint">{r.decision ? `Helps decide: ${low(r.decision)}. ` : ""}You get your own to change. The original stays as it is.</span><button className="btn primary" onClick={onUse}>Use this report</button></>}>
    <div className="desk"><Page spec={spec} scoped={scoped?.spec} mode="view" scale={Math.min(1, (w - 60) / g)} sheetGap={24} /></div></Dialog>;
}
/* What data there is, in numbers. Each one opens what it means. */
