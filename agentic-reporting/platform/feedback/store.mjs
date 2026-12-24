// The comments: one append-only list in STATE/comments.jsonl. Nothing in it is ever changed; a change is a new line.
//   new { id, by, text, spot }   text { id, by, text }   back { id, by }   state { id, state, note, version }
import { appendFileSync, chmodSync, mkdirSync, openSync, readFileSync, readSync, statSync, closeSync } from "node:fs";
import path from "node:path";
import { addressOnly, nameOnly } from "./public/address.js";

export const STATES = { new: "New", work: "In work", done: "Done", no: "Not doing" };
export const LIMITS = { text: 2000, all: 5000, minute: 20, note: 500 };
/** No GitHub login can look like this, so nobody can be taken for its writer. */
export const COPY = "somebody, on the copy";
export class Refused extends Error { constructor(status, text) { super(text); this.status = status; } }

const words = (v, most, what) => { const t = typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : ""; if (!t) throw new Refused(400, `${what} is empty.`); if (t.length > most) throw new Refused(400, `${what} is longer than ${most} characters.`); return t; };
const page = (v) => { const a = addressOnly(v); if (!a) throw new Refused(400, "The address of the screen is missing."); return a; };
const number = (v, low, high) => (Number.isFinite(v) ? Math.round(Math.min(high, Math.max(low, v)) * 1000) / 1000 : 0);
const line = (v, most) => (typeof v === "string" ? v.replace(/[\p{Cc}]/gu, "").slice(0, most) : "");
/** Exactly these fields, whatever the browser sends. */
export const spotOf = (s) => ({
  page: page(s?.page), frames: (Array.isArray(s?.frames) ? s.frames : []).slice(0, 3).map((x) => line(x, 300)), at: line(s?.at, 400), tag: line(s?.tag, 30), name: nameOnly(s?.name),
  x: number(s?.x, 0, 1), y: number(s?.y, 0, 1), left: number(s?.left, 0, 1), top: number(s?.top, 0, 200000), width: number(s?.width, 0, 20000), height: number(s?.height, 0, 20000),
  version: line(s?.version, 80), person: line(s?.person, 80), role: line(s?.role, 80),
});

export function makeStore(dir, { now = () => new Date() } = {}) {
  mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
  const file = path.join(dir, "comments.jsonl"); let seen = "", all = new Map(), last = [];
  const sizeOf = () => { try { const s = statSync(file); return `${s.size}:${s.mtimeMs}`; } catch (e) { if (e.code === "ENOENT") return "none"; throw e; } };
  const FOLD = {
    new: (l) => all.set(l.id, { id: l.id, by: l.by, at: l.at, text: l.text, spot: l.spot, from: l.from, state: "new", note: "", version: "" }),
    text: (l) => { const c = all.get(l.id); if (c) Object.assign(c, { text: l.text, changed: l.at }); },
    back: (l) => { const c = all.get(l.id); if (c) c.back = l.at; },
    state: (l) => { const c = all.get(l.id); if (c) Object.assign(c, { state: l.state, note: l.note, version: l.version ?? "", state_at: l.at }); },
  };
  /** The command line writes to the same file, so it is read again whenever it changed. */
  function read() {
    const s = sizeOf(); if (s === seen) return all;
    all = new Map(); last = [];
    if (s !== "none") for (const t of readFileSync(file, "utf8").split("\n")) { if (!t) continue; let l; try { l = JSON.parse(t); } catch { console.error("feedback: a line in the list can't be read and is left out"); continue; } FOLD[l.op]?.(l); last.push(l); }
    seen = s; return all;
  }
  function add(l) {
    let gap = ""; // a line that was cut off when the machine stopped must not swallow the next one
    try { const n = statSync(file).size; if (n) { const h = openSync(file, "r"), b = Buffer.alloc(1); readSync(h, b, 0, 1, n - 1); closeSync(h); if (b[0] !== 10) gap = "\n"; } } catch (e) { if (e.code !== "ENOENT") throw e; }
    appendFileSync(file, `${gap}${JSON.stringify({ ...l, at: now().toISOString() })}\n`, { mode: 0o600 });
  }
  const busy = (by) => { const from = now().getTime() - 60000; if (last.filter((l) => l.by === by && Date.parse(l.at) > from).length >= LIMITS.minute) throw new Refused(429, "That was a lot at once. Please wait a minute."); };
  const own = (id, by) => { const c = read().get(id); if (!c || c.back) throw new Refused(404, "There is no such comment."); if (c.by !== by) throw new Refused(403, "Only the writer can change a comment."); return c; };
  return {
    list: () => [...read().values()].filter((c) => !c.back),
    write(by, text, spot) {
      read(); busy(by); if (all.size >= LIMITS.all) throw new Refused(507, "The list is full. Please tell the team.");
      const id = `F${all.size + 1}`, l = { op: "new", id, by, text: words(text, LIMITS.text, "The comment"), spot: spotOf(spot) }; add(l); return read().get(id);
    },
    change(id, by, text) { own(id, by); busy(by); add({ op: "text", id, by, text: words(text, LIMITS.text, "The comment") }); return read().get(id); },
    takeBack(id, by) { own(id, by); busy(by); add({ op: "back", id, by }); },
    /** A comment written on a copy, where nobody's real login was known: it says so instead of a name. Once only. */
    bring(c, from) {
      if ([...read().values()].some((x) => x.from === `${from} ${c.id} ${c.at}`)) return null;
      const id = `F${all.size + 1}`; add({ op: "new", id, by: COPY, text: words(c.text, LIMITS.text, "The comment"), spot: spotOf(c.spot), from: `${from} ${c.id} ${c.at}` }); return read().get(id);
    },
    /** For the people who repair things (feedback.mjs), never for the page. */
    settle(id, state, note = "", version = "") {
      const c = read().get(id); if (!c || c.back) throw new Refused(404, `There is no comment ${id}.`);
      if (!Object.hasOwn(STATES, state) || state === "new") throw new Refused(400, "That is no state.");
      add({ op: "state", id, state, note: state === "work" ? "" : words(note, LIMITS.note, state === "done" ? "What changed" : "The reason"), version: line(version, 80) }); return read().get(id);
    },
  };
}
