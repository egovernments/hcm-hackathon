/** @jsxImportSource preact */
// "Open in Superset": what comes along and what does not, before anything is made there.
import { useEffect, useState } from "preact/hooks";
import { Dialog, Loading, Problem } from "./bits.tsx";
import { savedNow } from "./going.ts";
import { post } from "./net.ts";
type Line = { part: string; words: string };
type Look = { saved: { id: string; version: number }; there: boolean; edited: boolean; choose: boolean; token: string | null; opens: string; charts: number; edits: string[]; kept: Line[]; changed: Line[]; lost: Line[]; goTo: string | null; url: string | null };
const List = ({ l }: { l: Line[] }) => <ul class="su-carry">{l.map((x) => <li><b>{x.part}</b> {x.words}</li>)}</ul>;
/** `draft`: it is not being sent yet. `had`: the report saved before looking; only when looking saved another one, the page says so. `body`: the report as it stands on the page, `kept`: called with the draft that was saved for it. The address works once and for 15 minutes, so it is asked for here and never earlier. */
export function ToSuperset({ draft, had, body, kept, onClose }: { draft: boolean; had: Look["saved"] | null; body: () => object; kept: (s: Look["saved"]) => void; onClose: () => void }) {
  const [d, setD] = useState<Look | null>(null), [e, setE] = useState<Error | null>(null), [pick, setPick] = useState<"keep" | "replace" | "">(""), [gone, setGone] = useState(false), [busy, setBusy] = useState(true), [first] = useState(had);
  const look = (more: object = {}) => { setBusy(true); setE(null); setGone(false); post<Look>("superset", { ...body(), ...more }).then((x) => { kept(x.saved); setD(x); }, (x: Error & { saved?: Look["saved"] }) => { if (x.saved) kept(x.saved); setE(x); }).finally(() => setBusy(false)); };
  useEffect(() => look(), []);
  useEffect(() => { if (!d?.goTo) return; const t = setTimeout(() => setGone(true), 14 * 60_000); return () => clearTimeout(t); }, [d?.goTo]);
  const choose = (v: "keep" | "replace") => { setPick(v); look({ onEdits: v, token: d!.token }); };
  return <Dialog title="Open in Superset" onClose={onClose}>{e ? <Problem e={e} again={() => look()} /> : !d ? <Loading what="Checking what Superset can show" /> : <div class="tosup" aria-busy={busy}>
    <p>{d.there ? "Your dashboard from this report is there already. It gets the report as it stands here." : `This makes a dashboard of your own with ${d.charts} ${d.charts === 1 ? "chart" : "charts"} from this report.`} {d.opens}</p>
    {d.edits.length > 0 && <fieldset class="su-when"><legend class="dg-h3">Changed in Superset since you last sent it</legend><ul class="su-carry">{d.edits.map((x) => <li>{x}</li>)}</ul>
      <label class="ck"><input type="radio" name="edits" checked={pick === "keep"} disabled={busy} onChange={() => choose("keep")} /><span>Keep those changes<small>Everything else is updated from the report</small></span></label>
      <label class="ck"><input type="radio" name="edits" checked={pick === "replace"} disabled={busy} onChange={() => choose("replace")} /><span>Replace them<small>The dashboard is as the report says. The changes are lost</small></span></label></fieldset>}
    <section><h3 class="dg-h3">Not carried over{d.lost.length ? ` (${d.lost.length})` : ""}</h3>{d.lost.length ? <><p class="q">In place of each of these the dashboard has a sentence that says so.</p><List l={d.lost} /></> : <p class="q">Every part of the report comes along.</p>}</section>
    {d.changed.length > 0 && <section><h3 class="dg-h3">Looks different there ({d.changed.length})</h3><List l={d.changed} /></section>}
    {d.kept.length > 0 && <details><summary>The same in Superset ({d.kept.length})</summary><List l={d.kept} /></details>}
    <p class="q">{draft && savedNow(first, d.saved) && "The report was saved as a draft. "}Nothing changes in Superset until you press the button. It opens in a new tab.</p>
    <div class="dg-row tosup-go">{d.url && <a class="dg-btn" href={d.url} target="_blank" rel="noreferrer">Open Without Updating</a>}
      {gone ? <button class="dg-btn dg-btn-primary dg-push" onClick={() => look(pick ? { onEdits: pick, token: d.token } : {})}>Check Again</button>
        : d.goTo && !busy ? <a class="dg-btn dg-btn-primary dg-push" href={d.goTo} target="_blank" rel="noreferrer" onClick={() => setTimeout(onClose, 300)}>{d.there ? "Update and Open" : "Create Dashboard"}</a>
        : <button class="dg-btn dg-btn-primary dg-push" disabled>{busy ? "Checking" : d.there ? "Update and Open" : "Create Dashboard"}</button>}</div></div>}</Dialog>;
}
