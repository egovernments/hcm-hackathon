const $ = (s) => document.querySelector(s), el = (t, p = {}, ...c) => { const e = Object.assign(document.createElement(t), p); e.append(...c); return e; };
const api = async (path, o) => { const r = await fetch(path, o), b = await r.json(); if (!r.ok) throw Object.assign(new Error(b.error.message), b.error, { status: r.status }); return b; };
const EXAMPLES = {
  "Coverage by district and cycle": "SELECT campaign, cycle, state, lga,\n       sum(cov_treated) AS treated_where_target, sum(target) AS target_sum,\n       if(sum(records) = 0, NULL, round(100 * sum(cov_treated) / nullIf(sum(target), 0), 1)) AS percent_of_target\nFROM fact_performance\nGROUP BY campaign, cycle, state, lga\nORDER BY campaign, cycle, percent_of_target",
  "Visits per day": "SELECT date, sum(records) AS visits, sum(treated) AS treated\nFROM fact_performance\nGROUP BY date\nHAVING visits > 0\nORDER BY date",
  "Why children were not treated": "SELECT reason, sum(n) AS visits\nFROM (\n  SELECT arrayJoin([('Refused', refused), ('Absent', absent), ('House closed', house_closed), ('Ineligible', ineligible),\n    ('Migrated', migrated), ('Referred', referred), ('Vomited or failed', failed), ('No stock', no_stock), ('Died', died)]) AS x,\n    x.1 AS reason, x.2 AS n\n  FROM fact_performance\n  WHERE campaign = 'SMC 2026'\n)\nGROUP BY reason\nORDER BY visits DESC",
  "Phones that never synced": "SELECT lga, count() AS distributors\nFROM fact_sync_cycle\nWHERE latest AND sync_status = 'Never synced'\nGROUP BY lga\nORDER BY distributors DESC",
};
const me = await api("/api/me");
if (!me.signedIn) {
  $("#main").replaceChildren(el("h1", { className: "dg-title", textContent: "Ask in SQL" }), el("section", { className: "dg-card narrow" }, el("h2", { className: "dg-h2", textContent: "Sign in" }), el("p", { textContent: "You see only the rows and columns your role and places allow." }),
    el("div", { className: "dg-row" }, ...me.tenants.map((t, i) => el("a", { className: `dg-btn${i ? "" : " dg-btn-primary"}`, href: `/auth/login?tenant=${encodeURIComponent(t.tenant)}`, textContent: t.label })))));
} else {
  $("#me").append(el("span", { className: "dg-wide-only", textContent: [me.name, me.role, me.places?.join(", ") ?? (me.role && "whole campaign")].filter(Boolean).join(" · ") }), el("a", { href: "/auth/logout", textContent: "Sign out" }));
  if (!me.sql) $("#main").replaceChildren(el("h1", { className: "dg-title", textContent: "Ask in SQL" }), el("div", { className: "dg-alert" }, el("strong", { textContent: "This page is not open to you" }), el("p", { textContent: me.why })));
  else work();
}
async function work() {
  $("#main").replaceChildren($("#work").content.cloneNode(true));
  const sql = $("#sql"), note = (text, bad, detail) => $("#note").replaceChildren(bad ? el("div", { className: "dg-alert" }, el("strong", { textContent: "That did not run" }), el("p", { textContent: text }), ...(detail ? [el("small", { textContent: detail })] : [])) : text), bad = () => { const a = $("#note .dg-alert"); if (a) a.dataset.kind = "error"; };
  for (const [k, v] of Object.entries(EXAMPLES)) $("#examples").append(el("option", { value: v, textContent: k }));
  sql.value = Object.values(EXAMPLES)[0];
  $("#examples").onchange = (e) => { if (e.target.value) sql.value = e.target.value; e.target.value = ""; };
  let last, running;
  const run = async () => {
    if (running) return;
    running = new AbortController(); $("#run").disabled = true; $("#stop").hidden = false; note("Asking ClickHouse…");
    try {
      const r = last = await api("/api/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sql: sql.value }), signal: running.signal });
      const num = r.columns.map((c) => /^(Nullable\()?(U?Int|Float|Decimal)/.test(c.type));
      $("#result").replaceChildren(el("div", { className: "dg-table-wrap", tabIndex: 0 }, el("table", { className: "dg-table dg-table-dense" }, el("thead", {}, el("tr", {}, ...r.columns.map((c, i) => el("th", { textContent: c.name, className: num[i] ? "num" : "", title: c.type })))),
        el("tbody", {}, ...r.rows.map((x) => el("tr", {}, ...x.map((v, i) => v === null ? el("td", { className: "none", textContent: "blank" }) : el("td", { textContent: typeof v === "object" ? JSON.stringify(v) : num[i] ? Number(v).toLocaleString("en", { maximumFractionDigits: 6 }) : v, className: num[i] ? "num" : "" }))))))));
      note(`${r.rows.length.toLocaleString("en")} rows${r.more ? `, the first of more. This page stops at ${me.max.rows.toLocaleString("en")}` : ""}. ${(r.ms / 1000).toFixed(2)} seconds, ${Number(r.read.rows_read).toLocaleString("en")} rows read. Ran as ${me.runsAs}.`);
      $("#csv").disabled = !r.rows.length;
    } catch (e) {
      if (e.name === "AbortError") note("Stopped.");
      else if (e.status === 401) location.reload();
      else { note(e.message, true, e.detail !== e.message && e.detail); bad(); }
    } finally { running = null; $("#run").disabled = false; $("#stop").hidden = true; }
  };
  $("#run").onclick = run; $("#stop").onclick = () => running?.abort();
  sql.onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) run(); };
  $("#csv").onclick = () => {
    // A cell that starts with = + - or @ would run as a formula in Excel, unless it is a plain number.
    const cell = (v) => { let s = v === null ? "" : String(v); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
    const url = URL.createObjectURL(new Blob([[last.columns.map((c) => c.name), ...last.rows].map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
    el("a", { href: url, download: "answer.csv" }).click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  try {
    const { tables } = await api("/api/tables");
    const draw = (f) => $("#tables").replaceChildren(...tables.map((t) => ({ t, c: t.columns.filter((c) => !f || (t.name + c.name + c.about).toLowerCase().includes(f)) })).filter((x) => x.c.length).map(({ t, c }) =>
      el("details", { open: !!f && c.length < 12 }, el("summary", { textContent: t.name, title: t.about }), el("p", { textContent: t.about }), el("dl", {}, ...c.flatMap((x) => [el("dt", {}, el("button", { textContent: x.name, title: `${x.type}. Click to add to the query`, onclick: () => { sql.setRangeText(x.name, sql.selectionStart, sql.selectionEnd, "end"); sql.focus(); } })), el("dd", { textContent: x.about })])))));
    draw(""); $("#find").oninput = (e) => draw(e.target.value.trim().toLowerCase());
  } catch (e) { note(e.message, true); }
}
