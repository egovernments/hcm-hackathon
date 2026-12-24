// Written by build.mjs from src/. Don't edit.
// The tabs "Queries" and "SQL": the reader's own, decided by the sharing service (log.mjs); here it is only laid out.
import { exact, queryOf, stamp } from "./audit.js";
const $ = (id) => document.getElementById(id), form = $("filters");
const el = (tag, text, cls) => { const x = document.createElement(tag); if (text !== undefined) x.textContent = text; if (cls) x.className = cls; return x; };
const TOOL = { v1: "reports", reading: "reports", chat: "chat", console: "setup", export: "files", writer: "writer", share: "sharing", bridge: "superset", engine: "engine", unnamed: "unnamed" }, SAID = { files: "File maker", writer: "Report writer", sharing: "Sharing and schedules", unnamed: "A program without a name" };
for (const [k, v] of Object.entries(SAID)) form.tool.append(new Option(v, k));
const toolOf = (l) => l.self ? "program" : TOOL[l.tool] ?? "program", toolName = (k) => SAID[k] ?? [...form.tool.options].find((o) => o.value === k)?.textContent ?? "A test program";
const RESULT = { done: ["Answered", "success"], partly: ["Not everything answered", "warning"], refused: ["Refused", "warning"] };
let names = {}, turn = 0, at = "actions"; const name = (k) => k === "not known" ? "something that isn't in the catalogue" : names[k] ?? k; // "not known" and "left out" are the record's own words
const wanted = (l) => { const t = toolOf(l); return (form.programs.checked || form.tool.value === "program" || t !== "program") && (!form.tool.value || t === form.tool.value); };
const get = async (path) => { const r = await fetch(path, { headers: { accept: "application/json" } }); if (r.status === 401) { location.assign("/auth/login?next=" + encodeURIComponent(location.pathname)); throw 0; } if (!r.ok) throw r.status; return r.json(); };
const tag = ([text, kind]) => { const x = el("span", text, "dg-tag"); x.dataset.kind = kind; return x; };
const cell = (x) => { const td = el("td"); td.append(x); return td; };
const listed = (l) => l.length > 3 ? `${l.slice(0, 3).join(", ")} and ${l.length - 3} more` : l.join(", ");
const uniq = (l) => [...new Set(l)];
const OP = { eq: "is", in: "is", neq: "is not", not_in: "is not", gt: "over", gte: "at least", lt: "under", lte: "at most", contains: "contains" };
const filterText = (f) => `${name(f.dimension)} ${OP[f.op] ?? (f.op === "not known" ? "compared with" : f.op)} ${[f.value].flat().map((v) => ({ "left out": "a value that isn't kept", "not known": "a value that isn't in the data" })[v] ?? v).join(", ")}`;
const words = (r) => ({ answered: "answered", "not answered": "not answered" })[r] ?? `not answered (${r})`;
function opener(tr, columns, label, fill) {
  const b = el("button", "Details", "dg-btn dg-btn-small open"); let open; b.type = "button"; b.setAttribute("aria-expanded", "false"); b.setAttribute("aria-label", `Details: ${label}`); tr.append(cell(b));
  b.addEventListener("click", () => { if (open) { open.remove(); open = null; } else { open = el("tr", undefined, "more-of"); const td = el("td"); td.colSpan = columns; fill(td); open.append(td); tr.after(open); } b.setAttribute("aria-expanded", String(Boolean(open))); });
}
const facts = (l) => { const dl = el("dl"); for (const [k, v] of l) if (v !== undefined && v !== null && v !== "") dl.append(el("dt", k), el("dd", String(v))); return dl; };
function statement(s) { const pre = el("pre", s.sql ?? "This statement isn't shown: it contains a value or something that is closed to some people, or its text wasn't kept.", "sql"); pre.tabIndex = 0; return pre; }

function queryRow(l) {
  const tr = el("tr"), what = uniq(l.questions.flatMap((q) => q.measures)).map(name), split = uniq(l.questions.flatMap((q) => q.splits)).map(name);
  tr.append(el("td", stamp.format(new Date(l.at)), "when"), el("td", (what.length ? listed(what) : "No measure") + (split.length ? `, by ${listed(split)}` : ""), "what"), el("td", toolName(toolOf(l))), cell(tag(RESULT[l.outcome])));
  opener(tr, 5, stamp.format(new Date(l.at)), (td) => {
    td.append(facts([["Time", exact.format(new Date(l.at))], ["Area added by the rule", l.area ?? (l.outcome === "refused" ? "none: refused before that step" : "none: the whole programme")], ["Reason", l.reason], ["Scheduled run", l.run], ["Question in the chat", l.turn], ["Time taken", l.ms === undefined ? undefined : `${l.ms} ms for the whole request`], ["Request", l.id]]));
    const ol = el("ol", undefined, "asked");
    for (const q of l.questions) ol.append(el("li", `${q.measures.map(name).join(", ") || q.kind}${q.splits.length ? `, by ${q.splits.map(name).join(", ")}` : ""}${q.filters.length ? `, where ${q.filters.map(filterText).join(" and ")}` : ""}: ${words(q.result)}`));
    if (!l.questions.length) return td.append(el("p", "No figures were asked for in this request.", "dg-hint"));
    td.append(el("p", `${l.questions.length === 1 ? "One question" : `${l.questions.length} questions`} in this request:`), ol);
    if (l.fromMemory) td.append(el("p", "Answered from memory, so no SQL was run.", "dg-hint"));
    else if (l.sql) { const b = el("button", "Show the SQL", "dg-btn dg-btn-small"); b.type = "button"; b.addEventListener("click", async () => { b.disabled = true; try { const j = await get("/share/audit/sql?id=" + encodeURIComponent(l.id)); b.replaceWith(...(j.entries.length ? [el("p", "The statements of this request. Which one belongs to which question isn't recorded.", "dg-hint"), ...j.entries.map(statement)] : [el("p", "No SQL was kept for this request.", "dg-hint")])); } catch { b.disabled = false; } }); td.append(b); }
  });
  return tr;
}
function sqlRow(s) {
  const tr = el("tr"); tr.append(el("td", stamp.format(new Date(s.at)), "when"), el("td", (s.sql ?? "Left out").replace(/\s+/g, " ").slice(0, 110) + (s.sql?.length > 110 ? "…" : ""), "what"), el("td", toolName(toolOf(s))), el("td", `${s.ms} ms`), cell(tag(s.ok ? ["Done", "success"] : ["Failed", "error"])));
  opener(tr, 6, stamp.format(new Date(s.at)), (td) => td.append(facts([["Time", exact.format(new Date(s.at))], ["Request", s.id]]), statement(s))); return tr;
}
async function show(kind) {
  const mine = ++turn, box = $(`tab-${kind}`), note = box.querySelector(".count"), body = box.querySelector("tbody"), wrap = box.querySelector(".dg-table-wrap"); note.textContent = "Loading…";
  const f = { person: "", from: form.from.value, to: form.to.value, outcome: form.outcome.value }, q = new URLSearchParams(queryOf(f)); q.delete("limit"); if (form.programs.checked || form.tool.value === "program") q.set("programs", "1");
  try {
    const j = await get(`/share/audit/${kind}?${q}`); if (mine !== turn) return; if (j.names) names = j.names; const l = j.entries.filter(wanted);
    if (kind === "sql") box.querySelector("p").hidden = j.open === false; body.replaceChildren(...l.map(kind === "sql" ? sqlRow : queryRow)); wrap.hidden = !l.length;
    note.textContent = j.open === false ? "SQL isn't open to your role for now. What you asked for is under Queries." : j.recorded === false ? "Nothing has been recorded yet." : (l.length ? `${l.length} ${(kind === "sql" ? "statement" : "request") + (l.length === 1 ? "" : "s")}, newest first${j.more ? "; older ones are left out here" : ""}.` : "Nothing fits these choices.") + (j.entries.length > l.length ? ` ${j.entries.length - l.length} more don't fit your choices.` : "") + (j.programs ? ` ${j.programs.toLocaleString("en-GB")} from test programs are hidden.` : "");
  } catch (e) { if (mine === turn) { wrap.hidden = true; note.textContent = e === 403 ? "This isn't open to your role." : "This can't be read right now. Reload the page in a minute."; } }
}
const pick = (k) => { at = k; form.person.closest("label").hidden = document.querySelector(".notes").hidden = k !== "actions"; // the other two are the reader's own, so whose lines and who may see them is said there
  for (const b of $("tabs").querySelectorAll("button")) { const on = b.dataset.tab === k; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; } for (const s of document.querySelectorAll("[data-panel]")) s.hidden = s.dataset.panel !== k; if (k !== "actions") show(k); };
$("tabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) pick(b.dataset.tab); });
$("tabs").addEventListener("keydown", (e) => { const l = [...$("tabs").querySelectorAll("button")], i = l.indexOf(document.activeElement), to = { ArrowRight: i + 1, ArrowLeft: i - 1 }[e.key]; if (i >= 0 && l[to]) { l[to].focus(); pick(l[to].dataset.tab); } });
form.addEventListener("change", () => { if (at !== "actions") show(at); });
