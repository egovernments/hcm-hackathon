import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";

/* A word in a sentence that opens a list of choices. */
export function Slot({ label, children, aria, empty, wide }: { label: string; children: (close: () => void) => ReactNode; aria: string; empty?: boolean; wide?: boolean }) {
  const [open, setOpen] = useState(false), btn = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); btn.current?.focus(); };
  return <>
    <button ref={btn} type="button" className={"slot" + (empty ? " empty-slot" : "")} aria-haspopup="dialog" aria-expanded={open} aria-label={`${aria}: ${label}. Change`} onClick={() => setOpen(!open)}>{label}<Icon n="chevron" s={14} /></button>
    {open && <Pop anchor={btn.current!} onClose={close} wide={wide} label={aria}>{children(close)}</Pop>}
  </>;
}
export function Pop({ anchor, onClose, children, wide, tall, label }: { anchor: HTMLElement; onClose: () => void; children: ReactNode; wide?: boolean; /** Uses the whole height of the window. */ tall?: boolean; label: string }) {
  const ref = useRef<HTMLDivElement>(null), [at, setAt] = useState<React.CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.getBoundingClientRect(), w = Math.min(wide ? 380 : 300, innerWidth - 16), below = innerHeight - a.bottom - 12, above = a.top - 12, up = below < 260 && above > below;
      setAt({ width: w, left: Math.max(8, Math.min(a.left, innerWidth - w - 8)), maxHeight: Math.min(tall ? 9999 : 560, up ? above : below), ...(up ? { bottom: innerHeight - a.top + 4 } : { top: a.bottom + 4 }) });
    };
    place(); addEventListener("resize", place); return () => removeEventListener("resize", place);
  }, []);
  // Focus can only move in once the box has its place; before that it is hidden.
  const placed = at.visibility !== "hidden";
  useEffect(() => { if (placed) (ref.current?.querySelector<HTMLElement>("input,[aria-selected=true],button") ?? ref.current)?.focus({ preventScroll: true }); }, [placed]);
  useEffect(() => {
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose(); };
    addEventListener("pointerdown", down, true); return () => removeEventListener("pointerdown", down, true);
  }, []);
  return createPortal(<div ref={ref} className="pop" role="dialog" aria-label={label} tabIndex={-1} style={at} onKeyDown={(e) => {
    if (e.key === "Escape") { e.stopPropagation(); onClose(); }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { const f = [...ref.current!.querySelectorAll<HTMLElement>("input,button:not(:disabled)")], i = f.indexOf(document.activeElement as HTMLElement); e.preventDefault(); f[(i + (e.key === "ArrowDown" ? 1 : -1) + f.length) % f.length]?.focus(); }
  }}>{children}</div>, document.body);
}
export function Dialog({ title, onClose, children, size = "", foot }: { title: string; onClose: () => void; children: ReactNode; size?: string; foot?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  return <dialog ref={ref} className={"dlg " + size} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
    <div className="dlg-in"><header><h2>{title}</h2><button className="icon-btn" aria-label="Close" onClick={onClose}><Icon n="x" /></button></header><div className="dlg-body">{children}</div>{foot && <footer>{foot}</footer>}</div>
  </dialog>;
}
export type Opt = { key: string; label: string; plain?: string; group?: string; off?: string };
export function Choices({ options, value, onPick, search, multi, footer }: { options: Opt[] | null; value?: string | string[]; onPick: (k: string) => void; search?: boolean; multi?: boolean; footer?: ReactNode }) {
  const [t, setT] = useState(""); const on = (k: string) => Array.isArray(value) ? value.includes(k) : value === k;
  if (!options) return <p className="pop-wait">Checking what works here…</p>;
  const hit = options.filter((o) => !t || (o.label + " " + (o.plain ?? "")).toLowerCase().includes(t.toLowerCase()));
  const ok = hit.filter((o) => !o.off), off = hit.filter((o) => o.off), groups = [...new Set(ok.map((o) => o.group ?? ""))];
  return <>
    {search && options.length > 7 && <div className="pop-search"><Icon n="search" s={16} /><input value={t} onChange={(e) => setT(e.target.value)} placeholder="Find" aria-label="Find a choice" onKeyDown={(e) => { if (e.key === "Enter" && ok[0]) onPick(ok[0].key); }} /></div>}
    <div className="pop-list" role="listbox" aria-multiselectable={multi || undefined}>
      {groups.map((g) => <div key={g} role="group" aria-label={g || undefined}>{g && <div className="pop-group">{g}</div>}
        {ok.filter((o) => (o.group ?? "") === g).map((o) => <button key={o.key} role="option" aria-selected={on(o.key)} className="opt" onClick={() => onPick(o.key)}><span className="opt-tick">{on(o.key) && <Icon n="check" s={15} />}</span><span><b>{o.label}</b>{o.plain && <small>{o.plain}</small>}</span></button>)}</div>)}
      {!ok.length && <p className="pop-wait">Nothing here matches "{t}".</p>}
      {off.length > 0 && <details className="off" open><summary>{off.length} that don't work with this number</summary>{off.map((o) => <div key={o.key} className="opt dead"><span /><span><b>{o.label}</b><small>{o.off}</small></span></div>)}</details>}
    </div>{footer}
  </>;
}
