/* The small bar on the picked part: what people do most, right where they look. Everything else is in the panel at the side. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { convert, waysToShow, type Ways } from "../change";
import { Icon } from "../icons";
import { usePack } from "../lib";
import { Pop } from "../Popover";
import type { Section, Show } from "../types";
import { Picture } from "./pictures";

export type Hand = { /** Opens the panel, where it isn't beside the page anyway. */ more?: () => void; step: (id: string, by: -1 | 1) => void; set: (s: Section) => void; copy: (s: Section) => void; remove: (s: Section) => void; first: string | null; last: string | null };
const KINDS: { show: Show; label: string; kind: "number" | "ranking" | "trend" | "bands" | "map" }[] = [{ show: "kpi", label: "Number", kind: "number" }, { show: "bar", label: "Ranking", kind: "ranking" }, { show: "line", label: "Trend", kind: "trend" }, { show: "table", label: "Table", kind: "bands" }, { show: "map", label: "Map", kind: "map" }];

export function Tools({ s, hand, edit }: { s: Section; hand: Hand; /** Starts typing in this place of the part. */ edit?: (field: "title" | "note" | "text") => void }) {
  const [menu, setMenu] = useState<HTMLElement | null>(null), counted = s.show !== "text" && !!s.query.kind && s.query.kind !== "rows" && !s.data;
  // The bar stays in sight while its part does: it slides down along a long one.
  const bar = useRef<HTMLDivElement>(null); useLayoutEffect(() => { const b = bar.current!, part = b.closest<HTMLElement>(".sec")!, desk = b.closest<HTMLElement>(".desk"); if (!desk) return;
    const keep = () => { const r = part.getBoundingClientRect(), k = r.width / part.offsetWidth || 1, over = desk.getBoundingClientRect().top + 6 - (r.top - 9 * k - b.offsetHeight); b.style.setProperty("--dy", (over > 0 ? Math.min(over, Math.max(0, r.height - 8)) / k : 0) + "px"); };
    keep(); desk.addEventListener("scroll", keep, { passive: true }); const o = new ResizeObserver(keep); o.observe(part); return () => { desk.removeEventListener("scroll", keep); o.disconnect(); }; }, [s.id]);
  const B = ({ n, label, on, off }: { n: string; label: string; on: () => void; off?: boolean }) => <button type="button" aria-label={label} title={label} disabled={off} onClick={on}><Icon n={n} /></button>;
  return <div className="tools" ref={bar} role="toolbar" aria-label={`Tools for ${s.title || "this part"}`} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return; const l = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled)")], i = l.indexOf(document.activeElement as HTMLElement); e.preventDefault(); l[(i + (e.key === "ArrowRight" ? 1 : -1) + l.length) % l.length]?.focus(); }}>
    <B n="up" label="Move up" off={hand.first === s.id} on={() => hand.step(s.id, -1)} /><B n="down" label="Move down" off={hand.last === s.id} on={() => hand.step(s.id, 1)} />
    {counted && <button type="button" className="say" aria-haspopup="dialog" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon n={s.show} />Type</button>}
    {!edit ? null : s.show === "text" && s.block !== "issues" ? <button type="button" className="say" onClick={() => edit("text")}><Icon n="text" />Text</button> : <button type="button" className="say" onClick={() => edit("title")}><Icon n="text" />Title</button>}
    {edit && s.show !== "text" && <button type="button" className="say" onClick={() => edit("note")}><Icon n="note" />Note</button>}
    {!hand.more && <B n="copy" label="Duplicate" on={() => hand.copy(s)} />}<B n="trash" label="Remove" on={() => hand.remove(s)} />{hand.more && <B n="sliders" label="Details" on={hand.more} />}
    {menu && <Pop anchor={menu} label="Show it as" onClose={() => setMenu(null)}><Types s={s} pick={(x) => { setMenu(null); hand.set(x); }} /></Pop>}
  </div>;
}
function Types({ s, pick }: { s: Section; pick: (s: Section) => void }) {
  const pack = usePack(), [ways, setWays] = useState<Ways | null>(null);
  useEffect(() => { let on = true; waysToShow(pack, s).then((w) => on && setWays(w)); return () => { on = false; }; }, []);
  return <ul className="types">{KINDS.map((k) => <li key={k.show}><button type="button" aria-pressed={s.show === k.show} disabled={!ways || !!ways[k.show]} onClick={async () => pick(k.show === s.show ? s : await convert(pack, s, k.show))}><Picture kind={k.kind} /><span><b>{k.label}</b>{ways?.[k.show] && <small>{ways[k.show]}</small>}</span></button></li>)}</ul>;
}
