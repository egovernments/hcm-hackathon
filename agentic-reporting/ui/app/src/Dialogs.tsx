import { where } from "./mine.ts";
import { ask } from "./net";
import { useEffect, useMemo, useState } from "react";
import { suppliedFile } from "./supersetParts";
import { Body } from "./Blocks";
import { Icon } from "./icons";
import { cap, clone, extrasFor, forAudience, uid, usePack, useSection } from "./lib";
import { Dialog } from "./Popover";
import { sendError } from "./Send";
import { credentials, may } from "./access.ts";
import { fits, listSaved, newSpec, toContract, useApp, versionsOf, useScoped, versionSpec, type Saved } from "./store";
import type { Report, Section, Spec } from "./types";

export function Borrow({ spec, onClose, onTake }: { spec: Spec; onClose: () => void; onTake: (s: Section) => void }) {
  const pack = usePack(), app = useApp(), type = pack.campaigns.find((c) => c.name === spec.campaign)?.type, [mine, setMine] = useState<Saved[]>([]), [t, setT] = useState(""), [took, setTook] = useState<string[]>([]);
  useEffect(() => { listSaved(app).then(setMine).catch(() => {}); }, []);
  const all: { key: string; title: string; sections: Section[]; mine?: boolean }[] = useMemo(() => [...mine.filter((m) => m.id !== spec.id && m.spec?.sections).map((m) => ({ key: m.id, title: m.title, sections: m.spec.sections, mine: true })), ...pack.reports.map((r: Report) => ({ key: r.key, title: r.title, sections: r.sections.filter((s) => fits(s, type)) })).filter((r) => r.sections.some((s) => !s.needs))], [mine, pack]);
  const [at, setAt] = useState<string>(pack.reports.find((r) => r.key !== spec.basedOn)?.key ?? "");
  const q = t.trim().toLowerCase(), hit = (s: Section, r: { title: string }) => !q || (s.title + " " + r.title).toLowerCase().includes(q);
  const shown = q ? all.flatMap((r) => r.sections.filter((s) => hit(s, r) && !s.needs).map((s) => ({ s, r }))).slice(0, 12) : (all.find((r) => r.key === at)?.sections ?? []).filter((s) => !s.needs).map((s) => ({ s, r: all.find((r) => r.key === at)! }));
  const scoped = useScoped(app, useMemo(() => ({ ...spec, sections: shown.map((x) => x.s) }), [spec, at, q, all]));
  return <Dialog title="Borrow a part from another report" size="borrowing" onClose={onClose} foot={<><span className="hint">{took.length ? `${took.length} added to your page.` : "Your page gets a copy. The other report does not change."}</span><button className="btn primary" onClick={onClose}>Done</button></>}>
    <div className="borrow"><nav aria-label="Reports"><div className="pop-search"><Icon n="search" s={16} /><input value={t} onChange={(e) => setT(e.target.value)} placeholder="Find a part" aria-label="Find a part" /></div>
      <ul>{all.map((r) => <li key={r.key}><button aria-current={!q && at === r.key} onClick={() => { setAt(r.key); setT(""); }}>{r.title}<small>{r.mine ? "Yours, " : ""}{r.sections.length} parts</small></button></li>)}</ul></nav>
      <div className="borrow-list" key={q || at}>{shown.map(({ s, r }) => <BorrowItem key={r.key + s.id} s={s} view={scoped ? scoped.spec.sections.find((x) => x.id === s.id) ?? null : s} filters={scoped ? [] : spec.filters} from={r.title} spec={spec} took={took.includes(r.key + s.id)} onTake={() => { onTake({ ...clone(s), id: uid(), from: r.title, availability: undefined }); setTook([...took, r.key + s.id]); }} />)}{!shown.length && <p className="hint">Nothing matches "{t}".</p>}</div></div>
  </Dialog>;
}
function BorrowItem({ s, view, filters, from, spec, took, onTake }: { s: Section; view: Section | null; filters: Spec["filters"]; from: string; spec: Spec; took: boolean; onTake: () => void }) {
  const pack = usePack(), open = !!view && !view.hidden, data = useSection(open ? view!.query : {}, filters, open, true, open ? extrasFor(pack, view!) : []);
  return <article className="borrow-item"><header><div><h3>{s.title}</h3><small>From "{from}"</small></div><button className={"btn small" + (took ? " quiet" : "")} onClick={onTake}>{took ? <><Icon n="check" s={16} /> Added. Add again</> : "Borrow this"}</button></header><div className="borrow-prev" inert>{view?.hidden && view.hidden !== "wait" ? <p className="hint">This detail is not open to your role. {view.hidden}</p> : <Body section={view ?? s} spec={{ ...spec, orientation: "portrait" }} data={data} live={false} />}</div></article>;
}

export function SaveDialog({ spec, saved, template, onClose, onSave }: { spec: Spec; saved: Saved | null; template: boolean; onClose: () => void; onSave: (title: string, note: string, answers: string) => Promise<void> }) {
  const app = useApp(), [title, setTitle] = useState(spec.title), [note, setNote] = useState(""), [ans, setAns] = useState(spec.subtitle), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const go = async () => { setBusy(true); setErr(""); try { await onSave(title.trim() || "Untitled report", note, ans); } catch (e) { setErr(sendError(e, "The report wasn't saved.")); setBusy(false); } };
  return <Dialog title={template ? "Save as a template" : saved ? "Save a new version" : "Save this report"} size="small" onClose={onClose} foot={<><button className="btn quiet" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={go}>{busy ? "Saving…" : template ? "Save as a template" : "Save"}</button></>}>
    <form onSubmit={(e) => { e.preventDefault(); go(); }}>
      <label className="field">Name<input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
      {template ? <><label className="field">The question it answers<input value={ans} onChange={(e) => setAns(e.target.value)} /></label><p className="hint">Area and dates will be chosen each time. Measures and layout stay the same. A template keeps no figures, only the recipe.</p></>
        : <label className="field">What changed? <span className="opt-l">optional</span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder={saved ? "Added refusals by ward" : "First version"} /></label>}
      <p className="hint">{app.share && saved?.where !== "browser" ? "Saved for you only, until you share it." : `Saved in ${where.peek() === "account" ? "your account" : "this browser"} only, because the sharing service isn't running. Other people won't see it.`}</p>
      {err && <p className="err" role="alert">{err}</p>}<button hidden /></form></Dialog>;
}
export function Versions({ saved, onClose, onPick }: { saved: Saved; onClose: () => void; onPick: (s: Spec, n: number) => void }) {
  const app = useApp(), [v, set] = useState<Awaited<ReturnType<typeof versionsOf>> | null>(null), [err, setErr] = useState("");
  useEffect(() => { versionsOf(app, saved).then(set).catch((e) => setErr(e.message)); }, []);
  return <Dialog title="Earlier versions" size="small" onClose={onClose}>{err && <p className="err">{err}</p>}<ol className="versions">{v?.map((x) => <li key={x.n}><div><b>Version {x.n}</b> <span>{x.at ? new Date(x.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</span><p>{x.note || "No note"}</p></div>{x.n === saved.version ? <span className="hint">Latest</span> : <button className="btn small quiet" onClick={async () => { try { onPick(await versionSpec(app, saved, x), x.n); } catch (e: any) { setErr(e.message); } }}>Bring back</button>}</li>)}</ol><p className="hint">Bringing one back changes the page. Nothing is replaced until you save.</p></Dialog>;
}

export async function exportFile(app: ReturnType<typeof useApp>, spec: Spec, format: string) {
  // The partner copy is cut down here as well, so nothing internal is even in the request.
  const body = toContract(spec, forAudience(spec).sections);
  // Whoever may not make partner versions gets their own copy, also of a partner report shared with them.
  if (body.audience === "partner" && app.role !== "partner" && !may("share.partner")) body.audience = "internal";
  // Only through the sharing service, so role limits apply and the download is recorded.
  if (!app.share) throw new Error("Downloads need the sharing service, which is not running at the moment. You can still print this page.");
  let r: Response; try { r = (await suppliedFile(spec, format)) ?? await ask("/share/export", { method: "POST", headers: { "content-type": "application/json", ...credentials() }, body: JSON.stringify({ spec: body, format, role: app.role }) }); } catch { throw new Error("The file wasn't made. Check your connection and try again."); }
  if (!r.ok) { const j = await r.json().catch(() => ({})); if (r.status === 401) throw new Error("The file wasn't made. Sign in again, then download it."); if (r.status === 503) throw new Error("The file wasn't made. The data can't be reached. Try again in a minute."); throw new Error(j.error?.message ?? j.message ?? (typeof j.error === "string" ? j.error : "The file could not be made.")); }
  const b = await r.blob(), cd = r.headers.get("content-disposition") ?? "", name = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(cd)?.[1] ?? `${spec.title.replace(/[^\w -]/g, "")}.${format === "superset" ? "zip" : format}`;
  const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = decodeURIComponent(name); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return { name: a.download, size: b.size };
}
void cap; void newSpec;
