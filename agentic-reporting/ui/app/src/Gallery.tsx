import { where } from "./mine.ts";
import { inHouse, person, signedIn, writer } from "./access";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Icon } from "./icons";
import { cap, day, forAudience, isCoverage, low, stamp, usePack, whenOrder } from "./lib";
import { Page } from "./Page";
import { partsFor } from "./cardParts.ts";
import { ReportCard } from "./ReportCard";
import { words } from "./reports.words";
import { readerUrl } from "./access";
import { PARED } from "./pared";
import { Choices, Dialog, Slot } from "./Popover";
import { openTo, countWords, decideTemplate, submitTemplate, teamTemplates, fromReport, listSaved, reportsFor, removeSaved, useApp, useScoped, type Saved } from "./store";
import { campaign as activeCampaign } from "./guide/store.ts";
import type { Draft } from "./report/shelf";
import type { Report, Spec } from "./types";

/** What the first cards are about: six different questions, in this order. Whatever a role or campaign doesn't have is filled from the rest of the list. */
const SIX = ["campaign-review", "final-coverage", "cycle-comparison", "cycle-drop-off", "never-reached", "why-not-given", "stock-out-risk"];
const TYPES: Record<string, string> = { SMC: "malaria medicine (SMC)", ITN: "bed nets", IRS: "spraying (IRS)" };
const WHO: Record<string, string> = { national: "national teams", state: "state teams", district: "district teams", supervisor: "supervisors", partner: "partners", analyst: "data analysts" };
const WHEN: Record<string, string> = { daily: "every day", "end of cycle": "at the end of a cycle", after: "after the campaign" };
/** Where a report is when the sharing service did not take it. */
const here = () => (where.value === "account" ? "Saved in your account" : "Saved in this browser only");
const STATUS: Record<string, string> = { draft: "Not approved yet. ", unofficial: "Not approved. ", pending: "Waiting for approval. ", changes_requested: "Sent back for changes. ", official: "Approved. " };

type Unfinished = Draft & { id: string };
/** The person's unfinished reports, the newest first. The line under it says where they are kept. */
function Carry({ list, onDraft, onDrop }: { list: Unfinished[]; onDraft: (id: string) => void; onDrop: (d: Unfinished) => void }) {
  const [all, setAll] = useState(false), shown = all ? list : list.slice(0, 3), many = list.length > 1, them = many ? "They are" : "It is";
  return <section className="shelf carries" aria-label="Unfinished reports"><h2>Unfinished</h2>
    <ul>{shown.map((d) => <li className="carry" key={d.id}><span><b>{d.spec.title || "Untitled report"}</b> {d.saved ? "Changes not saved yet" : "Not saved yet"}, {d.spec.sections.length === 1 ? "1 part" : `${d.spec.sections.length} parts`}, last changed {stamp(d.at)}</span><button className="btn small quiet" onClick={() => onDraft(d.id)} aria-label={`Carry on with ${d.spec.title}`}>Carry on</button><button className="g-link" onClick={() => onDrop(d)} aria-label={`Throw away ${d.spec.title}`}>Throw away</button></li>)}</ul>
    <p className="hint">{where.value === "account" ? `${them} kept in your account.` : where.value === "page" ? `${many ? "They end" : "It ends"} when you close this page. Sign in to keep ${many ? "them" : "it"}.` : `${them} kept in this browser.`}{list.length > shown.length && <> <button className="g-link" onClick={() => setAll(true)}>Show {list.length - shown.length} more</button></>}</p></section>;
}
export function Gallery({ onUse, onOpen, onDraft, onDrop, drafts }: { onUse: (s: Spec) => void; onOpen: (s: Saved) => void; onDraft: (id: string) => void; onDrop: (d: Unfinished) => void; drafts: Unfinished[] }) {
  const pack = usePack(), app = useApp(), partner = app.role === "partner", reads = partner || app.role === "supervisor", slug = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const [who, setWho] = useState("any"), [when, setWhen] = useState("any"), camp = activeCampaign.value, setCampaign = (v: string) => { activeCampaign.value = v; };
  const campaign = pack.campaigns.some((c) => c.name === camp) ? camp : pack.campaigns[0]?.name ?? "", type = pack.campaigns.find((c) => c.name === campaign)?.type ?? "any";
  const [look, setLook] = useState<Report | null>(null), [saved, setSaved] = useState<Saved[]>([]), [gone, setGone] = useState<Saved | null>(null);
  const [team, setTeam] = useState<{ waiting: Saved[]; approved: Saved[] }>({ waiting: [], approved: [] }), load = () => { listSaved(app).then(setSaved).catch(() => setSaved([])); teamTemplates(app).then(setTeam).catch(() => {}); };
  useEffect(load, [app.role, app.share, app.me]);
  const act = async (f: () => Promise<unknown>, done: string) => { try { await f(); app.toast(done); } catch (e: any) { app.toast(e.message); } load(); };
  const fits = (r: Report) => (who === "any" || !r.for.length || r.for.includes(who)) && (when === "any" || r.when === when) && (type === "any" || !r.campaignTypes.length || r.campaignTypes.includes(type));
  const mine = (r: Report) => r.for.includes(app.role) ? 0 : 1;
  const specs = useMemo(() => new Map(pack.reports.map((r) => [r.key, fromReport(pack, r, campaign)])), [pack, campaign]);
  const open_ = useOpenTo(app, partner ? specs : null);
  const list = useMemo(() => reportsFor(pack, app.role, campaign).list.filter((r) => fits(r) && (!partner || !!open_?.has(r.key))).sort((a, b) => Number(a.when === "daily") - Number(b.when === "daily") || mine(a) - mine(b)), [pack, who, when, campaign, app.role, specs, open_]), full = list.filter((r) => !specs.get(r.key)!.missing?.length).length;
  const [all, setAll] = useState(false), six = SIX.map((k) => list.find((r) => r.key === k)).filter((r): r is Report => !!r), first = [...six, ...list.filter((r) => r.when !== "daily" && r.for.includes(app.role)), ...list.filter((r) => r.when !== "daily")].filter((r, i, l) => l.indexOf(r) === i).slice(0, 7);
  const W = words(), [find, setFind] = useState(""), wanted = find.trim().toLowerCase(), hit = (...l: (string | undefined)[]) => !wanted || wanted.split(/\s+/).every((w) => l.join(" ").toLowerCase().includes(w));
  // First: the one with a figure and a split for this person.
  const lead = useMemo(() => { const of = (r: Report) => partsFor(specs.get(r.key)!, app.role, (k) => isCoverage(pack, k), true), best = first.find((r) => of(r).length === 2) ?? first[0]; return { best, bare: new Set(first.filter((r) => !of(r).length)) }; }, [first.map((r) => r.key).join(), specs, app.role]);
  const card = (r: Report, large = false) => { const s = specs.get(r.key)!, n = s.missing?.length, camp = pack.campaigns.find((c) => c.name === campaign); return <ReportCard key={r.key + campaign + large} r={r} spec={s} large={large} onOpen={() => onUse(s)} reads={reads} last3={r.when === "daily" && !partner} read={!camp ? undefined : r.key === "campaign-review" ? readerUrl(slug(camp.name)) : large || reads ? () => readNow(partner ? { ...s, audience: "partner", sections: forAudience({ ...s, audience: "partner" }).sections.filter((x) => { const mine = open_?.get(r.key); return !x.query.kind ? x.show !== "text" : !mine || mine.has(x.id); }) } : s, r.key) : undefined}
    note={[r.when === "daily" && !partner ? W.daily : "", all && n ? `${n} more ${n === 1 ? "part is" : "parts are"} waiting for data` : ""].filter(Boolean).join(". ")} foot={PARED.previews && <button className="btn small quiet" onClick={() => setLook(r)}>Preview</button>} />; };
  const waiting = pack.waiting.filter(fits);
  const opt = (vals: string[], names: Record<string, string>, any: string) => [{ key: "any", label: cap(any) }, ...vals.map((v) => ({ key: v, label: cap(names[v] ?? v) }))];
  const whos = Object.keys(WHO).filter((w) => [...pack.reports, ...pack.waiting].some((r) => r.for.includes(w))), whens = whenOrder.filter((w) => [...pack.reports, ...pack.waiting].some((r) => r.when === w));
  const [allMine, setAllMine] = useState(false), shown = saved.filter((s) => hit(s.title, s.spec.campaign)), own = allMine || wanted || shown.length < 5 ? shown : shown.slice(0, 4);
  const mineRows = <>
      {own.map((s) => { const open = () => s.template ? onUse({ ...s.spec, id: "" }) : onOpen(s); return <Row key={s.id} title={s.title} onOpen={open} say={[s.template ? "Your template" : "", s.template ? (STATUS[s.status ?? ""] ?? "").replace(/\. $/, "") : "", s.spec.campaign, s.where === "browser" ? here() : "", s.updatedAt ? day(s.updatedAt) : ""]}
        more={<>{s.template && s.where === "service" && ["draft", "changes_requested", "unofficial"].includes(s.status ?? "draft") && app.me?.can?.["template.submit"] && <button className="btn small" onClick={() => act(() => submitTemplate(app, s.id), "Sent for approval. A state or national manager decides.")}>Ask for approval</button>}{(s.right === undefined || s.right === "own") && <button className="icon-btn tiny" aria-label={`Delete ${s.title}`} title="Delete" onClick={() => setGone(s)}><Icon n="trash" s={16} /></button>}</>} />; })}
    </>;
  const waits = <>
      {team.waiting.filter((s) => hit(s.title)).map((s) => <Row key={s.id} title={s.title} tag={W.waiting} onOpen={() => onUse({ ...s.spec, id: "" })} say={[`From ${s.owner ?? "a colleague"}`]}
        more={<><button className="btn small" onClick={() => act(() => decideTemplate(app, s.id, "approve"), `Approved. "${s.title}" is now ready for others`)}>Approve</button><button className="btn small quiet" onClick={() => act(() => decideTemplate(app, s.id, "request_changes", "Please look at it again"), "Sent back with a request for changes")}>Send back</button></>} />)}</>;
  const shared = <>
      {team.approved.filter((s) => hit(s.title)).map((s) => <Row key={s.id} title={s.title} onOpen={() => onUse({ ...s.spec, id: "" })} say={["Approved", `From ${s.owner ?? "a colleague"}`]} />)}</>;
  const rest = first.filter((r) => r !== lead.best), known = (r: Report) => hit(r.title, r.answers, ...r.sections.map((s) => s.title)), hero = !wanted && !all ? lead.best : undefined, cards = wanted ? list.filter(known) : all ? list : [...rest.filter((r) => !lead.bare.has(r)), ...rest.filter((r) => lead.bare.has(r))];
  const yours = saved.length + team.approved.length > 0 && <section className="shelf" key="mine"><h2>{team.approved.length ? W.team : W.yours}</h2><ul className="rl rl-rows">{mineRows}{shared}</ul>{own.length < shown.length && <button className="g-link" onClick={() => setAllMine(true)}>Show {shown.length - own.length} more</button>}</section>;
  return <div className="gallery frame">
    <div className="g-top">
      <div><h1>{W.h1}</h1>
      <p className="where"><Slot label={campaign} aria="Campaign">{(c) => <Choices value={campaign} options={pack.campaigns.map((x) => ({ key: x.name, label: x.name, plain: cap(TYPES[x.type] ?? x.type) }))} onPick={(k) => { setCampaign(k); c(); }} />}</Slot><span>{app.me?.area?.label ?? "All areas"}</span><span>{W.upTo} {pack.asOf.lastDay ? day(pack.asOf.lastDay, true) : "a date we don't know"}</span></p></div>
      <div className="g-find"><label className="g-search"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg><input type="search" value={find} placeholder={W.search} aria-label={W.search} onChange={(e) => setFind(e.target.value)} /></label><a className="btn" href="#/templates"><Icon n="plus" s={18} />{W.empty}</a>{writer.value && (signedIn.value || WRITES.includes(person.value.id)) && <a className="g-write" href={writer.value + (signedIn.value ? "" : `?as=${person.value.id}`)}>{W.write}</a>}</div>
    </div>
    {drafts.length > 0 && !wanted && <Carry list={drafts} onDraft={onDraft} onDrop={onDrop} />}
    {wanted && <p className="g-found" role="status">{W.found(own.length + cards.length + team.waiting.filter((s) => hit(s.title)).length + team.approved.filter((s) => hit(s.title)).length)}<button className="g-link" onClick={() => setFind("")}>{W.clear}</button></p>}
    {hero && <ul className="rl rl-hero">{card(hero, true)}</ul>}
    {team.waiting.some((s) => hit(s.title)) && <ul className="rl rl-rows rl-waits">{waits}</ul>}
    {wanted && yours}
    <section className="shelf" id="ready"><h2>{all ? W.all : W.ready}</h2>
      {all && !wanted && <div className="g-pick"><p className="sentence big">Show reports for <Slot label={who === "any" ? "anyone" : WHO[who] ?? who} aria="Who it's for">{(c) => <Choices value={who} options={opt(whos, WHO, "anyone")} onPick={(k) => { setWho(k); c(); }} />}</Slot>, used <Slot label={when === "any" ? "at any time" : WHEN[when] ?? when} aria="When">{(c) => <Choices value={when} options={opt(whens, WHEN, "at any time")} onPick={(k) => { setWhen(k); c(); }} />}</Slot>.</p>
        <span className="count" role="status">{countWords(list.length, full)}</span></div>}
      <ul className="rl rl-cards">{cards.map((r) => card(r))}</ul>
      {!list.length && !wanted && !all && <p className="hint">No ready-made reports for your role. What people send you is in your <a className="g-link" href="/r/inbox">inbox</a>.</p>}
      {!wanted && (all || list.length > 0) && <p className="rl-foot">{!all ? <button className="g-link" onClick={() => setAll(true)}>All {countWords(list.length, list.length)}</button> : <button className="g-link" onClick={() => { setAll(false); setWho("any"); setWhen("any"); scrollTo(0, 0); }}>Show fewer</button>}</p>}
      {import.meta.env.VITE_SUPERSET_REPORTS === "1" && all && inHouse && app.role !== "partner" && <p className="hint">Start from a Superset dashboard: <a className="g-link" href={(import.meta.env.VITE_SUPERSET_URL ?? "http://127.0.0.1:8517") + "/dashboard/list/"} target="_blank" rel="noopener">open one</a> and press Make a report, top right.</p>}
    </section>
    {!wanted && yours}
    {partner && !open_ ? <div className="rc-wait" aria-hidden="true"><i /><i /><i /></div> : !list.length && <p className="hint">No report fits both choices. Widen one of them, or start from an empty page.</p>}
    {wanted && !cards.length && !own.length && <p className="hint">{W.none(find.trim())}</p>}
    {all && !wanted && waiting.length > 0 && <details className="shelf g-later"><summary>{waiting.length} more are waiting for data</summary><p className="hint">Known reports that this data can't fill yet. They will move up here on their own when it can.</p>
      <ul className="waiting">{waiting.map((r) => <li key={r.key}><b>{r.title}</b><span>{r.answers}</span><small>{[...new Set(r.sections.map((s) => s.needs).filter(Boolean))][0] ? `Needs: ${low(String([...new Set(r.sections.map((s) => s.needs).filter(Boolean))][0]))}` : "Needs data that isn't loaded"}</small></li>)}</ul></details>}
    {look && <Look r={look} spec={specs.get(look.key)!} onClose={() => setLook(null)} onUse={() => onUse(specs.get(look.key)!)} />}
    {gone && <Dialog title={`Delete "${gone.title}"?`} size="small" onClose={() => setGone(null)} foot={<><button className="btn quiet" onClick={() => setGone(null)}>Keep it</button><button className="btn" onClick={async () => { await removeSaved(app, gone).catch((e) => app.toast(e.message)); setGone(null); load(); }}>Delete</button></>}><p>This removes your report and its earlier versions. Reports it was made from are not touched.</p></Dialog>}
  </div>;
}
/** Opens a ready-made report on the reading page. It goes there in the request, so an unfinished draft in this browser stays as it is. */
function readNow(spec: Spec, key: string) {
  const f = document.createElement("form"); f.method = "post"; f.action = readerUrl("draft"); f.hidden = true;
  for (const [name, value] of [["spec", JSON.stringify(spec)], ["from", `t_${key}`]]) { const i = document.createElement("input"); i.name = name; i.value = value; f.append(i); }
  document.body.append(f); f.submit(); f.remove();
}
/** The made-up people the report writer knows. It would open as somebody else for the others. */
const WRITES = ["national", "state", "state-2", "district", "district-2", "analyst", "partner"];
/** The ready-made reports with at least one part this person gets, as the sharing service says. null while it is asked; a report it can't answer about stays. */
function useOpenTo(app: ReturnType<typeof useApp>, specs: Map<string, Spec> | null) {
  const [v, set] = useState<{ of: unknown; keys: Map<string, Set<string> | null> } | null>(null);
  useEffect(() => { if (!specs) return; let on = true; Promise.all([...specs].map(async ([k, s]) => [k, await openTo(app, s).catch(() => null)] as [string, Set<string> | null])).then((l) => on && set({ of: specs, keys: new Map(l.filter(([, x]) => !x || x.size > 0)) })); return () => { on = false; }; }, [specs, app.share]);
  return v && v.of === specs ? v.keys : null;
}
/** One line for one report. The whole line opens it; what else can be done with it stands beside. */
function Row({ title, say, onOpen, more, tag }: { title: string; tag?: string; say: (string | false | undefined)[]; onOpen: () => void; more?: ReactNode }) {
  return <li data-tag={tag ? "" : undefined}><button className="rl-open" onClick={onOpen}><b>{title}</b>{tag && <span className="rl-tag">{tag}</span>}<small>{say.filter(Boolean).join(". ").replace(/\?\. /g, "? ")}</small></button><span className="rl-more"><button className="btn small" onClick={onOpen}>{words().change}<span className="visually-hidden">: {title}</span></button>{more}</span></li>;
}
function Look({ r, spec, onClose, onUse }: { r: Report; spec: Spec; onClose: () => void; onUse: () => void }) {
  const app = useApp(), scoped = useScoped(app, spec), w = Math.min(innerWidth - 60, 860), g = spec.orientation === "landscape" ? 1123 : 794;
  return <Dialog title={r.answers || r.title} size="look" onClose={onClose} foot={<><span className="hint">{r.decision ? `Helps decide: ${low(r.decision)}. ` : ""}You get your own to change. The original stays as it is.</span><button className="btn primary" onClick={onUse}>Use this report</button></>}>
    <div className="desk"><Page spec={spec} scoped={scoped?.spec} mode="view" scale={Math.min(1, (w - 60) / g)} sheetGap={24} /></div></Dialog>;
}
/* What data there is, in numbers. Each one opens what it means. */
