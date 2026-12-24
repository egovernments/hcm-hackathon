// Shows what /chat-log/api/ answers. Everything goes in as text, never as HTML.
import { read, write } from "./address.js";
const $ = (id) => document.getElementById(id), form = $("filter"), LIMIT = 25;
let { offset, open, ...chosen } = read(location.search); for (const [k, v] of Object.entries(chosen)) form.elements[k].value = v;
const remember = () => history.replaceState(null, "", location.pathname + write({ ...Object.fromEntries(new FormData(form)), offset, open }));
const el = (tag, kids = [], more = {}) => { const e = Object.assign(document.createElement(tag), more); e.append(...[kids].flat().map((k) => (k instanceof Node ? k : String(k)))); return e; };
const cell = (v, n) => el("td", v, n ? { className: "n" } : {});
const usd = (v) => `$${v.toFixed(v < 0.995 ? 3 : 2)}`, secs = (v) => `${v.toFixed(1)} s`, num = (v) => v.toLocaleString("en"), when = (at) => new Date(at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const RESULT = { finished: "Finished", stopped: "Stopped by the person", limit: "Limit reached", error: "Error" };
const get = async (what) => { const r = await fetch(`api/${what}`); if (r.status === 401) { location.reload(); throw new Error("Signing in again"); } const b = await r.json(); if (!r.ok) throw new Error(b.error); return b; };
const table = (heads, rows) => el("div", el("table", [el("thead", el("tr", heads.map(([t, n]) => el("th", t, n ? { className: "n" } : {})))), el("tbody", rows.map((r) => el("tr", r.map((v, i) => cell(v, heads[i][1])))))]), { className: "wide" });
const places = (l) => l.flatMap((p) => { const not = p.op ? ` (${p.op})` : ""; return Object.entries(p).filter(([k]) => k !== "op").map(([k, v]) => `${k}: ${[v].flat().join(", ")}${not}`); }).join("; ");
const NOT = "Not recorded", date = (at) => at.slice(0, 10), OP = { eq: "", in: "", neq: "not ", not_in: "not " };
const dates = (l) => !l.filters ? NOT : !l.dates ? "All" : l.dates.from ? `${date(l.dates.from)} to ${date(l.dates.to)}` : l.dates.last ? `The last ${l.dates.last}` : `${l.dates.count ?? 1} ${l.dates.period}, ending ${-(l.dates.offset ?? 0)} back`;
const filters = (l) => !l.filters ? NOT : l.filters.map((f) => `${f.dimension}: ${f.withheld ? "(value left out)" : (OP[f.op] ?? `${f.op} `) + [f.value].flat().join(", ")}`).join("; ") || "None";

function detail(d, t) {
  const looked = d.looked.length ? table([["Figure"], ["Split by"], ["Asked for"], ["Dates"], ["Other filters"], ["Rows", 1], ["Time", 1], [""]], d.looked.map((l) => [l.measure ?? l.kind, l.by ?? "", places(l.asked) || places(l.covers) || "The whole campaign", dates(l), filters(l), num(l.rows), l.filters ? secs(l.seconds) : NOT, l.refused ? "Refused" : ""])) : el("p", "No look-ups are recorded for this answer.");
  const calls = d.calls.length ? table([["Model"], ["Tokens in", 1], ["From cache", 1], ["Tokens out", 1], ["Time", 1], ["Cost", 1], [""]], d.calls.map((c) => [c.model, num(c.tokens.in), num(c.tokens.cached), num(c.tokens.out), secs(c.seconds), usd(c.usd), c.ok ? "" : `Failed: ${c.error}`])) : el("p", "No model was called.");
  return [el("h2", "Look-ups"), looked, el("h2", "Model calls"), calls, el("p", `Charts and tables shown: ${t.cards}. Sentences held back by the check: ${t.withheld}.`)];
}
function row(t, columns) {
  const b = el("button", "Open", { type: "button" }), more = el("tr", cell(""), { className: "open", hidden: true }), box = more.firstChild; box.colSpan = columns;
  b.setAttribute("aria-expanded", "false");
  const toggle = async () => {
    more.hidden = !more.hidden; b.textContent = more.hidden ? "Open" : "Close"; b.setAttribute("aria-expanded", String(!more.hidden));
    if (more.hidden || box.childElementCount) return;
    box.textContent = "Loading"; try { box.replaceChildren(...detail(await get(`turns/${encodeURIComponent(t.id)}`), t)); } catch (e) { box.textContent = e.message; }
  };
  b.onclick = () => { open = more.hidden ? t.id : open === t.id ? "" : open; remember(); toggle(); };
  if (open === t.id) toggle();
  return [el("tr", [cell(when(t.at)), cell(t.role ? `${t.person} (${t.role})` : t.person), cell((RESULT[t.result] ?? t.result) + (t.failed ? `, ${t.failed} failed model ${t.failed === 1 ? "call" : "calls"}` : "")), cell(t.looked || "None recorded", 1), cell(secs(t.seconds), 1), cell(usd(t.usd), 1), cell(b)]), more];
}
async function show() {
  const q = new URLSearchParams([...new FormData(form)].filter(([, v]) => v)); q.set("offset", offset); q.set("limit", LIMIT);
  try {
    const d = await get(`turns?${q}`), t = d.today;
    $("stored").textContent = d.notes.stored; $("tests").textContent = `${d.notes.tests} Starts on ${d.from}.`;
    $("names").hidden = !d.notes.names; $("names").textContent = d.notes.names ?? "";
    $("today").textContent = `Today: ${usd(t.usd)}${t.usdLimit ? ` of ${usd(t.usdLimit)} for everyone together` : ""}. Most questions by one person: ${t.mostQuestions}${t.questionsLimit ? ` of ${t.questionsLimit}` : ""}.`;
    $("more").hidden = !d.more; if (d.more) $("more").replaceChildren(el("a", d.more.text, { href: d.more.href })); $("total").textContent = `${num(d.total.turns)} answers, ${usd(d.total.usd)}`;
    $("turns").hidden = !d.turns.length; $("turns").tBodies[0].replaceChildren(...d.turns.flatMap((x) => row(x, 7)));
    $("newer").hidden = !d.page.prev; $("older").hidden = !d.page.next;
  } catch (e) { $("total").textContent = e.message; }
}
form.onsubmit = (e) => { e.preventDefault(); offset = 0; open = ""; remember(); show(); };
$("newer").onclick = () => { offset = Math.max(0, offset - LIMIT); open = ""; remember(); show(); }; $("older").onclick = () => { offset += LIMIT; open = ""; remember(); show(); };
show();
