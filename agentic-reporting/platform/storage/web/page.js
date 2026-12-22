// The Parquet page. A chosen file is read here, in the browser, first; nothing is sent until "Keep this file" is pressed.
import { describe, firstQuestion, KINDS, measuresOf, questionSql, questionWords, splitsOf } from "/describe.mjs";
const $ = (s, at = document) => at.querySelector(s);
const el = (tag, props = {}, ...kids) => { const { data, ...p } = props, n = Object.assign(document.createElement(tag), p); Object.assign(n.dataset, data); n.append(...kids.filter((k) => k !== null && k !== undefined && k !== false)); return n; };
const num = (v) => v === null || v === undefined ? "–" : Number(v).toLocaleString("en", { maximumFractionDigits: 2 });
const size = (b) => b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`;
const secs = (ms) => `${(ms / 1000).toFixed(ms < 9950 ? 2 : 0)} seconds`;
async function api(path, json, method) {
  const r = await fetch(path, json || method ? { method: method ?? "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(json ?? {}) } : {});
  const j = await r.json().catch(() => null); if (!r.ok) throw new Error(j?.error?.message ?? "That did not work. Try again."); return j;
}
const alertBox = (kind, title, text) => el("div", { className: "dg-alert", role: kind === "error" ? "alert" : "status", data: { kind } }, el("strong", { textContent: title }), el("p", { textContent: text }));
const btn = (text, on, primary) => el("button", { type: "button", className: `dg-btn${primary ? " dg-btn-primary" : ""}`, textContent: text, onclick: on });
const main = $("#main"), me = await api("/api/me");

/* ---- DuckDB in the browser, loaded when the first file is chosen */
let engine;
const duck = () => engine ??= (async () => {
  const d = await import("/duckdb/duckdb.js"), db = new d.AsyncDuckDB(new d.VoidLogger(), new Worker("/duckdb/duckdb-browser-eh.worker.js"));
  await db.instantiate("/duckdb/duckdb-eh.wasm"); await db.open({ query: { castBigIntToDouble: true } });
  const c = await db.connect(); await c.query(`SET custom_extension_repository = '${location.origin}/duckdb'`); // our own copy, so nothing is fetched from outside
  return { d, db, ask: async (sql) => (await c.query(sql)).toArray().map((r) => r.toJSON()) };
})().catch((e) => { engine = null; throw e; });

if (!me.signedIn) main.replaceChildren(el("h1", { className: "dg-title", textContent: "Big files" }), el("section", { className: "dg-card narrow" }, el("h2", { className: "dg-h2", textContent: "Sign in" }), el("p", { textContent: "See what is in a Parquet file, ask it a question, and use it in a report." }),
  el("div", { className: "dg-row" }, ...me.tenants.map((t, i) => el("a", { className: `dg-btn${i ? "" : " dg-btn-primary"}`, href: `/auth/login?tenant=${encodeURIComponent(t.tenant)}`, textContent: t.label })))));
else {
  $("#me").append(el("span", { className: "dg-wide-only", textContent: [me.name, me.role, me.places?.join(", ")].filter(Boolean).join(" · ") }), el("a", { className: "dg-link", href: "/auth/logout", textContent: "Sign out" }));
  if (!me.may.files) main.replaceChildren(el("h1", { className: "dg-title", textContent: "Big files" }), alertBox("info", "This page is not open to you", me.why)); else home();
}

async function home(problem) {
  const input = el("input", { type: "file", id: "file", accept: ".parquet,.pq", onchange: () => input.files[0] && look(input.files[0]) });
  const drop = el("div", { className: "drop" }, el("h2", { className: "dg-h2", textContent: "Drop a Parquet file here" }), el("p", { className: "muted", textContent: `Up to ${size(me.limit.bytes)}. It is read on your computer first.` }), input, btn("Choose a file", () => input.click(), true));
  drop.ondragover = (e) => { e.preventDefault(); drop.dataset.over = ""; }; drop.ondragleave = () => delete drop.dataset.over;
  drop.ondrop = (e) => { e.preventDefault(); delete drop.dataset.over; if (e.dataTransfer.files[0]) look(e.dataTransfer.files[0]); };
  const kept = el("section", { className: "dg-card" }), sets = el("section", { className: "dg-card" });
  main.replaceChildren(el("div", { className: "dg-row" }, el("h1", { className: "dg-title", textContent: "Big files" }), el("span", { className: "tag", data: { tag: "simulated" }, textContent: "Made-up data" })), ...(problem ? [alertBox("error", "That file did not open", problem)] : []), el("section", { className: "dg-card" }, drop), kept, sets);
  const fail = (at) => (e) => at.replaceChildren(alertBox("error", "This list did not load", e.message));
  api("/api/uploads").then(({ files }) => kept.replaceChildren(el("h2", { className: "dg-h2", textContent: "Files you kept" }), files.length ? table(["File", "Rows", "Size", ""], files.map((f) => [f.name, num(f.about.rows), size(f.bytes), btn("Open", () => view({ kept: f }))])) : el("p", { className: "dg-empty", textContent: "None yet." }), el("p", { className: "dg-hint", textContent: `Files are deleted after ${me.limit.keepDays} days.` }))).catch(fail(kept));
  api("/api/datasets").then(({ datasets }) => {
    const out = el("div", { id: "links", role: "status" });
    const get = async (d) => { out.replaceChildren(el("p", { textContent: "Making the links…" })); try { const r = await api("/api/links", { dataset: d.name, action: "download" }); out.replaceChildren(el("h3", { className: "dg-h3", textContent: `${d.label ?? d.name}: links for ${r.minutes} minutes` }), el("p", { className: "dg-hint", textContent: `Anyone who has a link can use it until then, so don't pass it on.${r.why ? ` These are copies made for you: ${r.why}.` : ""}` }), table(["File", "Rows", "Size"], r.links.map((l) => [el("a", { className: "dg-link", href: l.url, textContent: l.name }), num(l.rows), size(l.bytes)]))); } catch (e) { out.replaceChildren(alertBox("error", "No links were made", e.message)); } };
    sets.replaceChildren(el("h2", { className: "dg-h2", textContent: "Campaign datasets" }), table(["Dataset", "One row is", "Rows", ""], datasets.map((d) => [d.label ?? d.name, d.one_row_is ?? "", num(d.rows), btn("Get links", () => get(d))])), out);
  }).catch(fail(sets));
}
function table(heads, rows, numeric = ["Rows", "Size", "Blank"]) {
  return el("div", { className: "dg-table-wrap", tabIndex: 0 }, el("table", { className: "dg-table dg-table-dense" }, el("thead", {}, el("tr", {}, ...heads.map((h) => el("th", { textContent: h, className: numeric.includes(h) ? "num" : "" })))), el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((v, i) => el("td", { className: numeric.includes(heads[i]) ? "num" : "" }, v instanceof Node ? v : String(v))))))));
}

async function look(file) {
  if (!/\.(parquet|pq)$/i.test(file.name)) return home("Choose a Parquet file. Its name ends in .parquet.");
  main.replaceChildren(el("h1", { className: "dg-title", textContent: file.name }), el("p", { role: "status", textContent: "Reading the file on your computer…" }));
  const t0 = performance.now();
  try {
    const { d, db, ask } = await duck(), t1 = performance.now(), name = `f${Date.now()}.parquet`;
    await db.registerFileHandle(name, file, d.DuckDBDataProtocol.BROWSER_FILEREADER, true);
    const about = await describe(ask, name), t2 = performance.now();
    window.timings = { engine: t1 - t0, describe: t2 - t1 };
    view({ local: { name: file.name, bytes: file.size, about, file, ask, src: `read_parquet('${name}')` } });
  } catch (e) { console.warn(e); home("It may be damaged, locked with a password, or not a Parquet file."); }
}

function view({ local, kept }) {
  const f = kept ?? local, a = f.about, q = firstQuestion(a), note = el("div", { role: "status" }), answer = el("div", { id: "answer", role: "status" }), actions = el("div", { className: "dg-row" });
  const range = (c) => c.min === null ? c.examples.join(", ") : c.min === c.max ? (c.kind === "date" ? c.min : num(c.min)) : c.kind === "date" ? `${c.min} to ${c.max}` : `${num(c.min)} to ${num(c.max)}`;
  const pick = (label, options, value, on) => { const s = el("select", { className: "dg-input", onchange: () => on(s.value) }, ...options.map(([v, t]) => el("option", { value: v, textContent: t }))); s.value = value; return el("label", { className: "dg-field" }, el("span", { className: "dg-label", textContent: label }), s); };
  const measures = measuresOf(a), what = [["count|", "Number of rows"], ...measures.flatMap((c) => [[`sum|${c.name}`, `Total ${c.name}`], [`avg|${c.name}`, `Average ${c.name}`]])];
  const run = async () => {
    answer.replaceChildren(el("p", { textContent: "Working it out…" }));
    try {
      let r; if (kept) r = await api(`/api/uploads/${f.id}/ask`, { question: q });
      else { const sql = questionSql(a, q, f.src), t = performance.now(), rows = await f.ask(sql); r = { rows, ms: performance.now() - t, words: questionWords(q), by: "your browser" }; }
      window.lastAnswer = { ms: r.ms, by: r.by, rows: r.rows.length };
      const top = Math.max(...r.rows.map((x) => Math.abs(x.value ?? 0)), 1);
      answer.replaceChildren(el("h3", { className: "dg-h3", textContent: r.words }), q.by ? el("dl", { className: "bars" }, ...r.rows.flatMap((x) => { const i = el("i"); i.style.width = `${100 * Math.abs(x.value ?? 0) / top}%`; return [el("dt", { textContent: x.label ?? "Blank", title: x.label ?? "Blank" }), el("dd", {}, i), el("dd", { className: "num", textContent: num(x.value) })]; })) : el("p", { className: "dg-figure", textContent: num(r.rows[0].value) }), el("p", { className: "dg-hint", textContent: `Answered in ${secs(r.ms)} by ${r.by}.` }));
    } catch (e) { answer.replaceChildren(alertBox("error", "No answer", e.message)); }
  };
  const doing = async (text, fn) => { [...actions.children].forEach((b) => b.disabled = true); note.replaceChildren(el("p", { textContent: text })); try { await fn(); } catch (e) { note.replaceChildren(alertBox("error", "That did not work", e.message)); draw(); } };
  const draw = () => actions.replaceChildren(...(local ? [btn("Keep this file", () => doing("Sending the file…", keep), true)] : [
    btn("Make a report", () => doing("Making the report…", async () => { const r = await api(`/api/uploads/${f.id}/report`, { question: q }); const u = URL.createObjectURL(new Blob([JSON.stringify(r, null, 1)], { type: "application/json" })); el("a", { href: u, download: `${r.title}.report.json` }).click(); note.replaceChildren(alertBox("success", "The report is made", "It is a report file with the answer above inside it. Open it in the report tool.")); draw(); }), true),
    f.dataset ? null : btn("Make it a dataset", () => doing("Loading it into ClickHouse…", async () => { Object.assign(f, await api(`/api/uploads/${f.id}/dataset`, {})); note.replaceChildren(alertBox("success", "It is a dataset now", `${num(f.dataset.rows)} rows, loaded in ${secs(f.dataset.ms)}. Questions here now use it.`)); draw(); })),
    me.may.superset && me.may.supersetConnected ? btn("Send to Superset", () => doing("Sending to Superset…", async () => { Object.assign(f, await api(`/api/uploads/${f.id}/superset`, {})); note.replaceChildren(el("a", { className: "dg-link", href: f.superset.url, target: "_blank", rel: "noopener", textContent: "Open it in Superset" })); draw(); })) : null,
    btn("Delete", () => confirm(`Delete ${f.name}?`) && doing("Deleting…", async () => { await api(`/api/uploads/${f.id}`, null, "DELETE"); home(); }))].filter(Boolean)));
  async function keep() {
    const t0 = performance.now(), u = await api("/api/uploads", { name: f.name, bytes: f.bytes }), bar = el("progress", { max: 1, value: 0 }); note.append(bar);
    await new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open("PUT", u.url); x.upload.onprogress = (e) => bar.value = e.loaded / e.total; x.onload = () => x.status < 300 ? ok() : no(new Error("The store refused the file.")); x.onerror = () => no(new Error("The connection broke. Try again.")); x.send(f.file); });
    const t1 = performance.now(), done = await api(`/api/uploads/${u.id}/done`, {}); window.keepTimings = { upload: t1 - t0, check: performance.now() - t1 };
    view({ kept: done });
  }
  main.replaceChildren(el("div", {}, btn("Back to files", () => home())), el("h1", { className: "dg-title", textContent: f.name }), el("p", { textContent: `${num(a.rows)} rows, ${a.columns.length} columns, ${size(f.bytes)}. ${local ? "Still only on your computer." : "Kept for you."}` }),
    ...a.warnings.map((w) => alertBox(w.kind, w.title, w.text)),
    el("section", { className: "dg-card" }, el("h2", { className: "dg-h2", textContent: "Ask a first question" }), el("div", { className: "ask" }, pick("Show", what, "count|", (v) => { [q.how, q.measure] = v.split(/\|(.*)/s); q.measure ||= null; }), pick("For each", [["", "No split"], ...splitsOf(a).map((c) => [c.name, c.name])], q.by ?? "", (v) => q.by = v || null), btn("Ask", run)), answer),
    el("section", { className: "dg-card" }, actions, note),
    el("section", { className: "dg-card" }, el("h2", { className: "dg-h2", textContent: "What is in it" }), table(["Column", "Looks like", "Range or examples", "Blank"], a.columns.map((c) => [c.name, KINDS[c.kind], c.kind === "personal" ? "Hidden" : range(c), c.blanks === null ? "Not known" : num(c.blanks)])), el("p", { className: "dg-hint", textContent: `Types are worked out from column names and the first ${num(a.sampled)} rows. Check them.` })));
  draw(); run();
}
