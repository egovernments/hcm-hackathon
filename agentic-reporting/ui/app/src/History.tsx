/* What happened to a saved report: who made, changed, planned and sent it, when, and to how many. The sharing service decides who may read that; the page shows what comes. */
import { useEffect, useState } from "react";
import { historyRows, type Entry, type Row } from "./historyRows.mjs";
import { ShareError, share, versionSpec, versionsOf, type App, type Saved } from "./store";
import type { Spec } from "./types";

const when = (at: string) => at ? new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
/** Somebody who may only read the report, and an older sharing service, get the versions alone. Anything else that goes wrong is said. */
async function historyOf(app: App, s: Saved): Promise<{ entries: Entry[]; note?: string; missing?: string }> {
  if (s.where === "browser" || s.template || s.right === "view") return { entries: [] };
  try { return await share(app.role, `/reports/${s.id}/history`); }
  catch (e) { return { entries: [], ...(e instanceof ShareError && [403, 404].includes(e.status) ? {} : { missing: "Who changed and sent this can't be shown right now. The versions are below." }) }; }
}

export function HistoryList({ app, saved, onPick }: { app: App; saved: Saved; onPick: (s: Spec, n: number) => void }) {
  const [rows, set] = useState<Row[] | null>(null), [note, setNote] = useState(""), [err, setErr] = useState("");
  useEffect(() => { let on = true; Promise.all([historyOf(app, saved), versionsOf(app, saved)]).then(([h, v]) => { if (on) { set(historyRows(h.entries, v.list)); setNote([h.missing ?? h.note, v.note].filter(Boolean).join(" ")); } }).catch((e) => on && setErr(e.message)); return () => { on = false; }; }, []);
  const back = async (v: NonNullable<Row["version"]>) => { try { onPick(await versionSpec(app, saved, v), v.n); } catch (e: any) { setErr(e.message); } };
  return <>{err && <p className="err" role="alert">{err}</p>}{!rows && !err && <p className="hint" role="status">Looking it up</p>}
    {rows && <><ol className="versions">{rows.map((r) => <li key={r.key}><div><b>{r.plain.charAt(0).toUpperCase() + r.plain.slice(1)}</b><p><span>{[r.who, when(r.at)].filter(Boolean).join(", ")}</span></p>{r.note && <p className="hint">{r.note}</p>}</div>
      {r.version && (r.version.n === saved.version ? <span className="hint">Latest</span> : <button className="btn small quiet" aria-label={`Bring back version ${r.version.n}`} onClick={() => back(r.version!)}>Bring back</button>)}</li>)}</ol>
      {note && <p className="hint">{note}</p>}<p className="hint">Bringing one back changes the page. Nothing is replaced until you save.</p></>}</>;
}
