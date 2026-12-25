/** @jsxImportSource preact */
// Small pieces of the page that sets up a report: what each way of sending can carry, a message's preview, the titles partners see, "Save as template", and the plan of somebody who may only read.
import { useEffect, useState } from "preact/hooks";
import { Dialog, Loading, Problem, useRead } from "./bits.tsx";
import { howOften, list, low, outside, post, type Channel, type Send, type Setup, type Spec, type Titles, type When } from "./net.ts";

export const HOW: [When["type"], string][] = [["daily", "Every day"], ["weekly", "Every week"], ["monthly", "Every month"], ["campaign_days", "Every campaign day"], ["end_of_cycle", "At the end of each cycle"], ["once", "Once, now"]];
export const TIMES = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
export const covers = (w: When, n: number) => (n === -1 ? "These dates were chosen for this report. It always covers the same days." : w.type === "once" ? (n === 0 ? "It covers the campaign from its first day." : n === 1 ? "It covers the last day with data." : `It covers the last ${n} days with data.`) : n === 1 ? (w.type === "daily" || w.type === "campaign_days" ? "Each report covers the day before, or the last day with data if that day has none." : "Each report covers the last day with data.") : n ? `Each report covers the last ${n} days with data.` : "Each report covers the campaign from its first day.");
const AS: Record<string, string> = { link: "a link", pdf: "a PDF", docx: "a Word file", xlsx: "an Excel file" };
export const as = (l: string[]) => (l.some((f) => AS[f]) ? `as ${list(l.map((f) => AS[f] ?? f))}` : "");
/** What each way of sending can carry. Only email is connected. */
export const FORMATS: Record<string, [string, string, string?][]> = {
  email: [["link", "Interactive report (link)", "Opens in the browser. No file attached"], ["pdf", "PDF"], ["docx", "Word"], ["xlsx", "Excel"]],
  whatsapp: [["pdf", "PDF"], ["message", "Short message with a link"]], sms: [["line", "One line with a link"]],
};

export function Message({ c, id, onClose }: { c: Channel; id: string; onClose: () => void }) {
  const { d, e, again } = useRead<{ text: string; notice: string }>(`message?report=${encodeURIComponent(id)}&channel=${c.key}`);
  return <Dialog title={`${c.label} message, preview only`} onClose={onClose}>{e ? <Problem e={e} again={again} /> : !d ? <Loading what="Writing the message" /> : <><p class="say pre">{d.text}</p><p class="q">{d.notice} It is made from the report as last saved.{!outside.value && " The link works only on our private network."}</p></>}</Dialog>;
}
/** One question for all titles, in the sharing service's words. Nothing ticked means partners see the usual names. */
export function PartnerTitles({ spec, yes, set }: { spec: Spec; yes: string[]; set: (l: string[]) => void }) {
  const [t, setT] = useState<Titles | null>(null), [e, setE] = useState(""), key = JSON.stringify([spec.title, spec.sections]);
  useEffect(() => { const c = new AbortController(), w = setTimeout(() => post<Titles>("titles", { spec }, c.signal).then((x) => { setT(x); setE(""); }, (x) => x.name !== "AbortError" && setE(x.message)), 300); return () => { clearTimeout(w); c.abort(); }; }, [key]);
  if (e) return <p class="sub" role="alert">{e} Until this works, partners see the usual titles.</p>;
  if (!t || (!t.titles.length && !t.notShown.length)) return null;
  return <fieldset class="sub">{t.question && <legend>{t.question}</legend>}{t.titles.map((x) => <label class="ck"><input type="checkbox" checked={yes.includes(x.title)} onChange={() => set(yes.includes(x.title) ? yes.filter((y) => y !== x.title) : [...yes, x.title])} /><span>{x.title}<small>If not ticked, they see “{x.instead}”</small></span></label>)}
    {t.notShown.map((x) => <p>{x.why} They see “{x.instead}”.</p>)}</fieldset>;
}
/** What is in the report now, as a template of the person's own. The open report stays as it is. */
export function SaveAs({ d, spec, onClose }: { d: Setup; spec: Spec; onClose: () => void }) {
  const [title, setTitle] = useState(`${d.type.title || spec.title}, my version`.slice(0, 80)), [question, setQuestion] = useState((d.type.answers || spec.subtitle || "").slice(0, 160)), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [made, setMade] = useState("");
  const make = async (e: Event) => { e.preventDefault(); if (busy) return; if (!title.trim() || !question.trim()) return setErr("Give it a name and the question it answers."); setBusy(true); setErr(""); try { setMade((await post<{ id: string }>("type", { title, question, spec })).id); } catch (x) { setErr((x as Error).message); } setBusy(false); };
  return <Dialog title="Save as template" onClose={onClose}>{made ? <><p role="status">“{title}” is saved. Only you can see it.</p><a class="dg-btn l" href={`#/setup/${made}`}>Open the Template</a></> : <form class="dlg" onSubmit={make}>
    <p class="q">A template keeps the sections, not who gets the report or when. It works for any campaign and dates.</p>
    <label class="dg-field"><span class="dg-label">Name</span><input class="dg-input" maxLength={80} value={title} onInput={(e) => setTitle(e.currentTarget.value)} /></label>
    <label class="dg-field"><span class="dg-label">The question it answers</span><input class="dg-input" maxLength={160} value={question} onInput={(e) => setQuestion(e.currentTarget.value)} /></label>
    {err && <p class="bad" role="alert">{err}</p>}<button class="dg-btn dg-btn-primary l" disabled={busy}>{busy ? "Saving" : "Save Template"}</button></form>}</Dialog>;
}
export const ReadOnly = ({ sends }: { sends: Send[] }) => <><h2 class="dg-h3">Who gets it, and when</h2>{sends.some((s) => s.active) ? sends.filter((s) => s.active).map((s) => <p>{howOften(s)}, to {list(s.toWords.map(low))}</p>) : <p class="q">You have not been given a schedule for this report.</p>}</>;
