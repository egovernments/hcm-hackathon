// From a point on the screen to a description of what is there, and back again. It reads the app's page and changes nothing in it.
import { nameOnly } from "./address.js";

/** Attributes the app means to keep (its owner's list). Classes and positions change, words in aria-label too. */
const STABLE = ["data-sec", "data-at", "data-edit", "data-drill", "data-ask", "id"], NAMED = "button, a, summary, h1, h2, h3, h4, h5, h6";
const plain = (v) => v && v.length <= 60 && !/\s/.test(v);
const hit = (doc, sel) => { try { return doc.querySelectorAll(sel); } catch { return []; } };

/** The way to an element: from the nearest thing with a stable name, then by kind and order. */
export function pathOf(el) {
  const doc = el.ownerDocument, steps = [];
  for (let e = el; e && e !== doc.documentElement; e = e.parentElement) {
    const at = STABLE.map((a) => [a, e.getAttribute(a)]).find(([a, v]) => plain(v) && hit(doc, `[${a}="${CSS.escape(v)}"]`).length === 1);
    if (at) { steps.unshift(`[${at[0]}="${CSS.escape(at[1])}"]`); break; }
    if (e === doc.body) { steps.unshift("body"); break; }
    let n = 1; for (let s = e.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === e.localName) n++;
    steps.unshift(`${CSS.escape(e.localName)}:nth-of-type(${n})`);
  }
  return steps.join(" > ");
}
/** The name of the button or heading itself, or of the heading of the part it lies in. */
export function nameOf(el) {
  const own = el.closest(NAMED); if (own) return nameOnly(own.textContent);
  for (let e = el; e; e = e.parentElement) { const h = e.querySelector("h1, h2, h3, h4, h5, h6"); if (h) return nameOnly(h.textContent); }
  return "";
}
/** A frame inside the app's page, such as the PDF page, lies at another place and may be shown smaller. */
const placeIn = (frame, box) => { const r = frame.getBoundingClientRect(), s = r.width / (frame.offsetWidth || 1) || 1; return { left: box.left + (r.left + frame.clientLeft * s) * box.scale, top: box.top + (r.top + frame.clientTop * s) * box.scale, scale: box.scale * s }; };
const inner = (el) => { if (el?.localName !== "iframe") return null; try { return el.contentDocument; } catch { return null; } };

/** x, y: the point inside the app's frame. */
export function describe(doc, x, y) {
  let d = doc, box = { left: 0, top: 0, scale: 1 }; const frames = [];
  for (;;) {
    const px = (x - box.left) / box.scale, py = (y - box.top) / box.scale, el = d.elementFromPoint(px, py) ?? d.body, next = frames.length < 3 && inner(el);
    if (next) { frames.push(pathOf(el)); box = placeIn(el, box); d = next; continue; }
    const r = el.getBoundingClientRect(), w = d.defaultView, part = (v, from, size) => (size ? Math.min(1, Math.max(0, (v - from) / size)) : 0);
    return { frames, at: pathOf(el), tag: el.localName, name: nameOf(el), x: part(px, r.left, r.width), y: part(py, r.top, r.height), left: part(px, 0, w.innerWidth), top: py + w.scrollY };
  }
}
/** The element of a comment, or null when the spot has changed. What still has the same name wins over what now stands at the same place. */
export function find(doc, spot) {
  let d = doc; const boxes = [];
  for (const f of spot.frames ?? []) { const el = hit(d, f)[0], next = inner(el); if (!next) return null; boxes.push(el); d = next; }
  if (!spot.at) return null;
  const there = [...hit(d, spot.at)].find((e) => e.localName === spot.tag);
  if (there && (!spot.name || nameOf(there) === spot.name)) return { el: there, boxes };
  if (spot.name && /^(button|a|summary|h[1-6])$/.test(spot.tag)) { const same = [...hit(d, spot.tag)].filter((e) => nameOf(e) === spot.name); if (same.length === 1) return { el: same[0], boxes }; }
  return there ? { el: there, boxes } : null;
}
/** Where the pin belongs inside the app's frame, and whether that spot can be seen now. */
export function pointOf({ el, boxes }, spot) {
  let box = { left: 0, top: 0, scale: 1 }; for (const f of boxes) box = placeIn(f, box);
  const r = el.getBoundingClientRect(), px = r.left + spot.x * r.width, py = r.top + spot.y * r.height; if (!r.width && !r.height) return { seen: false };
  const inside = (e, x, y) => { for (let p = e.parentElement; p && p !== p.ownerDocument.body; p = p.parentElement) { const o = p.ownerDocument.defaultView.getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(o.overflowX + o.overflowY)) { const b = p.getBoundingClientRect(); if (x < b.left - 1 || x > b.right + 1 || y < b.top - 1 || y > b.bottom + 1) return false; } } return true; };
  const x = box.left + px * box.scale, y = box.top + py * box.scale, w = (boxes[0] ?? el).ownerDocument.defaultView;
  return { x, y, seen: x >= 0 && y >= 0 && x <= w.innerWidth && y <= w.innerHeight && inside(el, px, py) && (!boxes[0] || inside(boxes[0], x, y)) };
}

/** Two pins on one spot: the later one stands beside the earlier, so that both can be clicked. */
export function apart({ x, y }, taken, step = 26) { while (taken.some((t) => Math.abs(t.x - x) < step && Math.abs(t.y - y) < step)) x += step; return { x, y }; }
