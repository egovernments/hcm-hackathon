/* Dragging, the same for a part on the page and a new one from the list, with a mouse, a pen or a finger.
   What is dragged goes along as a picture of itself, and a line with words says where it lands. A finger presses for a moment first, so that swiping still scrolls. */
import { useEffect, useMemo, useRef, type RefObject } from "react";

export type Dragged = { /** The part itself while it moves; a new one has none yet. */ self?: string; /** Starts at once under a finger too: for handles. */ now?: boolean; drop: (before: string | null) => void };
const PRESS = 320, FAR = 6, EDGE = 64;
/** Fields and links keep their own way of being pressed. */
const own = (e: React.PointerEvent) => !!(e.target as Element).closest("input, textarea, select, a[href], [contenteditable=true], .sec-note button");
const titleOf = (s?: HTMLElement | null) => s && (s.querySelector(".sec-title")?.textContent?.trim() || s.getAttribute("aria-label"));

export function useDrag(desk: RefObject<HTMLElement | null>) {
  const line = useRef<HTMLDivElement>(null), says = useRef<HTMLSpanElement>(null), busy = useRef(false), stop = useRef<() => void>(() => {});
  // Once a part is in hand, the finger moves it and not the page. The browser takes that only from a listener that was there before the touch.
  useEffect(() => { const hold = (e: TouchEvent) => { if (busy.current && e.cancelable) e.preventDefault(); }, menu = (e: Event) => { if (busy.current) e.preventDefault(); }; document.addEventListener("touchmove", hold, { passive: false }); document.addEventListener("contextmenu", menu); return () => { document.removeEventListener("touchmove", hold); document.removeEventListener("contextmenu", menu); stop.current(); }; }, []);
  const start = useMemo(() => (e: React.PointerEvent, d: Dragged) => {
    if (e.button || !e.isPrimary || busy.current || (!d.now && own(e))) return;
    stop.current();
    const from = e.currentTarget as HTMLElement, thing = (d.self ? from.closest<HTMLElement>("[data-sec]") : null) ?? from, x0 = e.clientX, y0 = e.clientY, touch = e.pointerType === "touch" && !d.now, r0 = thing.getBoundingClientRect();
    let px = x0, py = y0, before: string | null = null, valid = false, raf = 0, wait = 0, ghost: HTMLElement | null = null;

    const aim = () => {
      const L = line.current, paper = desk.current?.querySelector<HTMLElement>(".paper"); if (!L || !paper) return;
      const box = paper.getBoundingClientRect(), secs = [...paper.querySelectorAll<HTMLElement>("[data-sec]")], others = secs.filter((s) => s.dataset.sec !== d.self);
      valid = px > box.left - 60 && px < box.right + 60; L.hidden = !valid; if (!valid) return;
      const inline = (s: HTMLElement) => s.parentElement!.querySelectorAll("[data-sec]").length > 1;
      let i = others.findIndex((s) => { const r = s.getBoundingClientRect(); return py < r.top || (py <= r.bottom && (inline(s) ? px < r.left + r.width / 2 : py < r.top + r.height / 2)); }); if (i < 0) i = others.length;
      before = others[i]?.dataset.sec ?? null;
      const next = others[i]?.getBoundingClientRect(), last = others[i - 1]?.getBoundingClientRect(), row = (s: HTMLElement | undefined, r: DOMRect | undefined) => !!s && !!r && inline(s) && py >= r.top && py <= r.bottom;
      // Beside a key number the line stands up; between parts it lies in the gap.
      const side = row(others[i], next) ? next!.left - 9 : row(others[i - 1], last) ? last!.right + 5 : null, tall = row(others[i], next) ? next! : last;
      const place = side !== null ? { left: side, top: tall!.top, width: 5, height: tall!.height } : next ? { left: next.left, top: next.top - Math.min(16, last && next.top > last.bottom ? (next.top - last.bottom) / 2 + 3 : 14), width: next.width, height: 5 }
        : last ? { left: last.left, top: last.bottom + 8, width: last.width, height: 5 } : { left: box.left + 40, top: Math.min(box.top + 200, innerHeight - 80), width: box.width - 80, height: 5 };
      for (const [k, v] of Object.entries(place)) L.style.setProperty(k, v + "px");
      const me = secs.findIndex((s) => s.dataset.sec === d.self), same = me >= 0 && (secs[me + 1]?.dataset.sec ?? null) === before, title = titleOf(others[i - 1]);
      L.dataset.way = side !== null ? "side" : "between"; L.toggleAttribute("data-same", same);
      says.current!.textContent = same ? "Stays where it is" : !others[i - 1] ? "Goes here, at the start" : `Goes here, after ${title ? `“${title.length > 34 ? title.slice(0, 32).trimEnd() + "…" : title}”` : "the part above"}`;
    };
    const tick = () => { const b = desk.current?.getBoundingClientRect(); if (b) { const up = b.top + EDGE - py, down = py - (Math.min(b.bottom, innerHeight) - EDGE), v = up > 0 ? -Math.min(16, 3 + up / 5) : down > 0 ? Math.min(16, 3 + down / 5) : 0; if (v) { desk.current!.scrollBy(0, v); aim(); } } raf = requestAnimationFrame(tick); };
    const follow = () => { if (ghost) ghost.style.transform = `translate(${Math.max(8, Math.min(px - Math.min(x0 - r0.left, 40), innerWidth - ghost.offsetWidth - 8))}px,${py - 18}px)`; aim(); };
    const lift = () => { busy.current = true; ghost = pictureOf(thing); document.body.append(ghost); document.body.classList.add("dragging"); if (d.self) thing.dataset.lifted = ""; getSelection()?.removeAllRanges(); if (touch) navigator.vibrate?.(12); raf = requestAnimationFrame(tick); follow(); };
    const move = (m: PointerEvent) => {
      if (m.pointerId !== e.pointerId) return; px = m.clientX; py = m.clientY;
      if (!busy.current) { if (Math.hypot(px - x0, py - y0) <= FAR) return; if (touch) return end(false); lift(); }
      m.preventDefault(); follow();
    };
    const key = (k: KeyboardEvent) => { if (k.key === "Escape" && busy.current) { k.preventDefault(); k.stopPropagation(); end(false); } };
    const end = (land: boolean) => {
      clearTimeout(wait); cancelAnimationFrame(raf); removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", gone); removeEventListener("keydown", key, true); stop.current = () => {};
      if (!busy.current) return; busy.current = false; ghost?.remove(); document.body.classList.remove("dragging"); delete thing.dataset.lifted; if (line.current) line.current.hidden = true;
      if (land && valid) d.drop(before);
      const eat = (c: Event) => { c.stopPropagation(); c.preventDefault(); }; addEventListener("click", eat, { capture: true, once: true }); setTimeout(() => removeEventListener("click", eat, true), 0); // only the click of this drop, never the next one
    };
    const up = (u: PointerEvent) => { if (u.pointerId === e.pointerId) end(true); }, gone = (u: PointerEvent) => { if (u.pointerId === e.pointerId) end(false); };
    addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", gone); addEventListener("keydown", key, true); stop.current = () => end(false);
    if (touch) wait = window.setTimeout(lift, PRESS);
  }, []);
  return { start, mark: <div className="drop-line" ref={line} hidden aria-hidden="true"><span ref={says} /></div> };
}

/** What is in the hand: the part as it stands on the page, a little smaller, so that the page stays visible beneath it. */
function pictureOf(thing: HTMLElement): HTMLElement {
  const r = thing.getBoundingClientRect(), wide = thing.offsetWidth || r.width, k = Math.min(r.width / wide, 340 / wide, innerWidth * .7 / wide), box = document.createElement("div"), copy = thing.cloneNode(true) as HTMLElement;
  const paper = thing.closest(".paper"), phone = paper?.classList.contains("phone");
  for (const x of [copy, ...copy.querySelectorAll("[data-sec],[id]")]) if (!x.closest("svg")) { x.removeAttribute("id"); x.removeAttribute("data-sec"); }
  copy.querySelectorAll(".grip, .tip").forEach((x) => x.remove()); copy.classList.remove("on"); copy.style.width = wide + "px"; copy.style.transform = `scale(${k})`;
  box.className = `drag-ghost${paper ? " flow" : " palette"}${phone ? " phone" : ""}`; box.setAttribute("aria-hidden", "true"); box.inert = true;
  Object.assign(box.style, { width: wide * k + 24 + "px", height: Math.min(thing.offsetHeight * k, 210) + 24 + "px" }); box.append(copy);
  return box;
}
