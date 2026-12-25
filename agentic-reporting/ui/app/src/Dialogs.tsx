import { useCounted } from "./counted";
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
import { AskTyped, SAY_YES, wantsYes } from "./edit/AskTyped";
import { fits, listSaved, newSpec, toContract, useApp, useScoped, type Saved } from "./store";
import { HistoryList } from "./History";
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
function BorrowItem({ s, view: given, filters, from, spec, took, onTake }: { s: Section; view: Section | null; filters: Spec["filters"]; from: string; spec: Spec; took: boolean; onTake: () => void }) {
  const pack = usePack(), view = useCounted(given ? [given] : [], filters, pack, spec.audience === "partner")[0] ?? given, open = !!view && !view.hidden, data = useSection(open ? view!.query : {}, filters, open, true, open ? extrasFor(pack, view!) : []);
  return <article className="borrow-item"><header><div><h3>{s.title}</h3><small>From "{from}"</small></div><button className={"btn small" + (took ? " quiet" : "")} onClick={onTake}>{took ? <><Icon n="check" s={16} /> Added. Add again</> : "Borrow this"}</button></header><div className="borrow-prev" inert>{view?.hidden && view.hidden !== "wait" ? <p className="hint">This detail is not open to your role. {view.hidden}</p> : <Body section={view ?? s} spec={{ ...spec, orientation: "portrait" }} data={data} live={false} />}</div></article>;
}

export function SaveDialog({ spec, saved, template, onClose, onSave }: { spec: Spec; saved: Saved | null; template: boolean; onClose: () => void; onSave: (title: string, note: string, answers: string, typedOk: string[]) => Promise<unknown> }) {
  const app = useApp(), [title, setTitle] = useState(spec.title), [note, setNote] = useState(""), [ans, setAns] = useState(spec.subtitle), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [ask, setAsk] = useState<string[]>([]), [yes, setYes] = useState(false), held = ask.length > 0 && !yes;
  // The sharing service knows who the report goes to already; when one of them sees less than the writer, it wants a yes first.
  const go = async () => { if (held) return; setBusy(true); setErr(""); try { await onSave(title.trim() || "Untitled report", note, ans, ask); } catch (e) { const w = wantsYes(e); if (w) { setAsk([...new Set([...ask, ...w])]); setYes(false); } else setErr(sendError(e, "The report wasn't saved.")); setBusy(false); } };
  return <Dialog title={template ? "Save as a template" : saved ? "Save a new version" : "Save this report"} size="small" onClose={onClose} foot={<><button className="btn quiet" onClick={onClose}>Cancel</button>{held && <span className="hint" role="status">{SAY_YES}</span>}<button className="btn primary" disabled={busy || held} onClick={go}>{busy ? "Saving…" : template ? "Save as a template" : "Save"}</button></>}>
    <form onSubmit={(e) => { e.preventDefault(); go(); }}>
      <label className="field">Name<input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
      {template ? <><label className="field">The question it answers<input value={ans} onChange={(e) => setAns(e.target.value)} /></label><p className="hint">Area and dates will be chosen each time. Measures and layout stay the same. A template keeps your words as they are, also numbers you typed. Figures are worked out fresh each time.</p></>
        : <label className="field">What changed? <span className="opt-l">optional</span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder={saved ? "Added refusals by ward" : "First version"} /></label>}
      <p className="hint">{app.share && saved?.where !== "browser" ? saved && !template ? "Whoever you shared this report with will see the new version." : "Saved for you only, until you share it." : `Saved in ${where.peek() === "account" ? "your account" : "this browser"} only, because the sharing service isn't running. Other people won't see it.`}</p>
      {ask.length > 0 && <AskTyped texts={ask} yes={yes} onYes={setYes} />}
      {err && <p className="err" role="alert">{err}</p>}<button hidden /></form></Dialog>;
}
export function Versions({ saved, onClose, onPick }: { saved: Saved; onClose: () => void; onPick: (s: Spec, n: number) => void }) {
  const app = useApp();
  return <Dialog title="History" size="small" onClose={onClose}><HistoryList app={app} saved={saved} onPick={onPick} /></Dialog>;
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
