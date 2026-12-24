/* A suggested change, laid over the report where it would go. Nothing in the report moves until the person accepts. */
import { useCounted } from "../counted";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Body, Paper } from "../Blocks";
import { PackCtx, usePack, useSection } from "../lib";
import { openReport } from "../openReport";
import { useApp, useScoped } from "../store";
import type { Section, Spec } from "../types";
import type { Proposal } from "./api.ts";
import { needPack, pack } from "./pack.ts";
import { accept, aside, covers, dismiss, fates, isOpen, isPhone, onPage, t, turns } from "./talk.ts";

type Spot = { id: string; at: "after" | "over" | "gone"; parts: Section[]; words: string[] };
function spots(p: Proposal, now: Spec): { spots: Spot[]; top: string[] } {
  const by = new Map<string, Spot>(), top: string[] = [], gone = new Set(p.changes.filter((c) => c.op === "remove").map((c) => c.part)), has = (id?: string) => now.sections.some((s) => s.id === id);
  for (const c of p.changes) {
    const i = p.spec.sections.findIndex((s) => s.id === c.part), part = p.spec.sections[i];
    if (c.op === "remove" && has(c.part)) by.set("g" + c.part, { id: c.part!, at: "gone", parts: [], words: [c.text] });
    else if (["change", "write"].includes(c.op) && has(c.part) && part) by.set("o" + c.part, { id: c.part!, at: "over", parts: [part], words: [c.text] });
    else if (["add", "write"].includes(c.op) && part) { let j = i - 1; while (j >= 0 && !has(p.spec.sections[j].id)) j--; let id = p.spec.sections[j]?.id ?? "";
      // Next to a part that would go, the new one is shown below it, so the two don't lie on top of each other.
      for (let n = now.sections.findIndex((s) => s.id === id) + 1; gone.has(now.sections[n]?.id); n++) id = now.sections[n].id;
      const k = "a" + id, x = by.get(k) ?? { id, at: "after" as const, parts: [], words: [] }; x.parts.push(part); x.words.push(c.text); by.set(k, x); }
    else top.push(c.text);
  }
  return { spots: [...by.values()], top };
}
function Preview({ s: given, spec }: { s: Section; spec: Spec }) {
  const s = useCounted([given], spec.filters, usePack(), spec.audience === "partner")[0], data = useSection(s.hidden ? {} : s.query, spec.filters, !s.hidden && !!s.query.kind);
  return <div className={"ch-prev" + (isPhone() ? " phone" : "")}><h3>{s.title}</h3>{s.hidden ? s.hidden === "wait" ? <div className="skeleton" /> : <p>{s.hidden}</p> : <Paper.Provider value={isPhone() ? 300 : 0}><Body section={s} spec={spec} data={data} live={false} /></Paper.Provider>}</div>;
}
function Layer({ p: given, desk }: { p: Proposal; desk: HTMLElement }) {
  const s = t(), r = openReport.value!, p = useMemo(() => ({ ...given, spec: r.take(given.spec, given.changes) }), [given, r.spec]), app = useApp(), plan = spots(p, r.spec), parts = plan.spots.flatMap((x) => x.parts), scoped = useScoped(app, { ...p.spec, audience: r.spec.audience, sections: parts }), shown = scoped?.spec ?? { ...p.spec, audience: r.spec.audience };
  const [at, setAt] = useState<Record<string, { top: number; left: number; width: number; height: number }>>({}), moved = useRef("");
  useLayoutEffect(() => {
    const place = () => { const d = desk.getBoundingClientRect(), out: typeof at = {}; for (const x of plan.spots) { const el = x.id ? desk.querySelector(`[data-sec="${CSS.escape(x.id)}"]`) : desk.querySelector(".doc-head"); if (!el) continue; const b = el.getBoundingClientRect(), pg = desk.querySelector(".paper")!.getBoundingClientRect(), wide = x.at === "after"; out[x.at + x.id] = { top: b.top - d.top + desk.scrollTop, left: (wide ? pg.left + 12 : b.left) - d.left + desk.scrollLeft, width: wide ? pg.width - 24 : b.width, height: b.height }; } setAt((o) => JSON.stringify(o) === JSON.stringify(out) ? o : out); };
    place(); const o = new ResizeObserver(place), i = setInterval(place, 400); o.observe(desk); return () => { o.disconnect(); clearInterval(i); };
  });
  useEffect(() => { if (moved.current === p.id || !Object.keys(at).length) return; moved.current = p.id; const y = Math.min(...plan.spots.map((x) => at[x.at + x.id]).filter(Boolean).map((b, i) => b.top + (plan.spots[i].at === "after" ? b.height : 0))); desk.scrollTo({ top: Math.max(0, y - desk.clientHeight / 3) }); }, [at]);
  const wait = fates.value[p.id]?.state === "busy", back = () => { aside.value = false; isOpen.value = true; };
  return <div className="ch-layer">
    {plan.spots.map((x) => { const b = at[x.at + x.id]; if (!b) return null; const style = { left: b.left, width: b.width, top: x.at === "after" ? b.top + b.height + 38 : b.top, ...(x.at === "gone" ? { height: b.height } : {}) };
      return <section key={x.at + x.id} className="ch-ghost" data-at={x.at} style={style} aria-label={x.words.join(". ")}><p className="ch-flag">{x.at === "after" ? s.wouldAdd : x.at === "gone" ? s.wouldRemove : s.wouldChange}</p>{x.parts.map((q) => <Preview key={q.id} s={shown.sections.find((y) => y.id === q.id) ?? { ...q, hidden: "wait" }} spec={shown} />)}</section>; })}
    {/* Only where the chat steps aside: beside it, its own card has the buttons. */ covers() && createPortal(<div className="ch-decide" role="group" aria-label={p.title}><div><b>{p.title}</b><small>{plan.top.length ? plan.top.join(". ") : s.nothingYet}</small></div>
      <button className="dg-btn dg-btn-primary dg-btn-small" disabled={wait} onClick={() => accept(p)}>{s.accept}</button><button className="dg-btn dg-btn-small" disabled={wait} onClick={() => dismiss(p)}>{s.dismiss}</button><button className="dg-btn dg-btn-text dg-btn-small" onClick={back}>{s.backToChat}</button></div>, desk.parentElement!)}
  </div>;
}
export default function OnPage() {
  useEffect(needPack, []);
  const id = onPage.value, r = openReport.value, desk = r ? document.querySelector<HTMLElement>(".editor > .desk") : null, p = turns.value.flatMap((x) => x.events).find((e): e is Extract<typeof e, { type: "proposal" }> => e.type === "proposal" && e.id === id), f = p && fates.value[p.id];
  const show = !!(p && desk && pack.value) && (!f || f.state === "busy") && (!covers() || aside.value);
  useEffect(() => { if (!show) aside.value = false; }, [!!p, !!desk, f?.state]);
  if (!show) return null;
  return createPortal(<PackCtx.Provider value={pack.value!}><Layer p={p!} desk={desk!} /></PackCtx.Provider>, desk!);
}
