// Written by build.mjs from src/. Don't edit.
// The Audit page: reads the sharing service's activity list as the person who is signed in, and changes nothing.
// Who sees which lines is decided there (GET /audit, readAudit in store.mjs), never here.
const ZONE = "Africa/Lagos", OFFSET = "+01:00", PAGE = 500, SHOWN = 50, DEEP = 12;
const stamp = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const exact = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export const TOOLS = { reports: "Campaign reports", setup: "Report setup", superset: "Superset", chat: "AI chat", schedule: "A schedule", engine: "Event engine", program: "A test program", none: "Not recorded" };
/** Where a line comes from. The tool's name is what the tool says about itself. */
export function toolOf(e) {
  if (e.person?.id === "engine") return "engine";
  if (e.source === "bridge") return "superset";
  if (e.source === "chat") return "chat";
  if (/^(schedule|setup)\.run$/.test(e.action)) return "schedule";
  if (e.app === "v1") return "reports";
  if (e.app === "console") return "setup";
  return e.app ? "program" : "none";
}
/** The sentence without the name in front and the reason behind: both have a place of their own. */
export function whatOf(e) {
  if (/^[A-Z]+ \//.test(e.action)) return e.outcome === "refused" ? "tried something that was refused" : "tried something that did not work";
  let s = e.plain ?? "", name = e.person?.label ?? "", why = e.detail?.reason ?? "";
  if (name && s.startsWith(name + " ")) s = s.slice(name.length + 1);
  for (const end of [` (refused: ${why})`, ` (failed: ${why})`]) s = s.replace(end, "");
  return s;
}
const count = (v) => Array.isArray(v) ? v.length : typeof v === "string" && v ? 1 : 0;
/** What opens under a line. Only fields named here are ever shown: no addresses of people, no filters, no text somebody typed. */
export function detailsOf(e) {
  const d = e.detail ?? {}, out = [["Time", `${exact.format(new Date(e.at))}`], ["Role", e.role], ["Area", e.area?.label]];
  if (e.report?.title) out.push(["Report", e.report.title]);
  if (/^[A-Z]+ \//.test(e.action)) out.push(["Address", e.action]);
  if (e.outcome !== "done") out.push(["Reason", d.reason]);
  out.push(["File", [d.formats ?? d.format].flat().filter(Boolean).join(", ").toUpperCase()], ["Sent by", d.channel], ["Recipients", count(d.to) || ""], ["Version", d.version]);
  if (d.simulated === true || d.simulated > 0) out.push(["Simulated", "yes, nothing was sent"]);
  out.push(["Run", d.run], ["Line", e.id]);
  return out.filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)]);
}
export const wanted = (e, f) => (f.programs || f.tool === "program" || toolOf(e) !== "program") && (!f.tool || toolOf(e) === f.tool);
/** The question to the service. A day is a day in West Africa, first and last included. */
export function queryOf(f, before) {
  const q = new URLSearchParams({ limit: String(PAGE) });
  if (f.person) q.set("person", f.person);
  if (f.outcome) q.set("outcome", f.outcome);
  if (f.from) q.set("from", new Date(`${f.from}T00:00:00.000${OFFSET}`).toISOString());
  if (f.to) q.set("to", new Date(`${f.to}T23:59:59.999${OFFSET}`).toISOString());
  if (before) q.set("before", String(before));
  return q.toString();
}

function start() {
  const $ = (id) => document.getElementById(id), form = $("filters"), rows = $("rows"), known = new Map(); let turn = 0, state;
  const el = (tag, text, cls) => { const x = document.createElement(tag); if (text !== undefined) x.textContent = text; if (cls) x.className = cls; return x; };
  const trouble = (head, text) => { $("page").hidden = true; $("trouble").hidden = false; $("trouble-head").textContent = head; $("trouble-text").textContent = text; };
  const signIn = () => location.assign("/auth/login?next=" + encodeURIComponent(location.pathname));
  for (const [k, v] of [["", "Any place"], ...Object.entries(TOOLS)]) form.tool.append(new Option(v, k));
  const filters = () => ({ person: form.person.value, tool: form.tool.value, from: form.from.value, to: form.to.value, outcome: form.outcome.value, programs: form.programs.checked });

  function line(e) {
    const tr = el("tr"), td = el("td", whatOf(e), "what"), b = el("button", "Details", "dg-btn dg-btn-small open"), act = el("td"), kind = { done: "success", refused: "warning", failed: "error" }[e.outcome], res = el("td"), tag = el("span", { done: "Done", refused: "Refused", failed: "Failed" }[e.outcome] ?? e.outcome, "dg-tag");
    if (kind) tag.dataset.kind = kind;
    b.type = "button"; b.setAttribute("aria-expanded", "false"); b.setAttribute("aria-label", `Details: ${e.person?.label ?? ""} ${whatOf(e)}`); act.append(b); res.append(tag);
    tr.append(el("td", stamp.format(new Date(e.at)), "when"), el("td", e.person?.label ?? ""), td, el("td", TOOLS[toolOf(e)]), res, act);
    let open;
    b.addEventListener("click", () => {
      if (open) { open.remove(); open = null; } else {
        open = el("tr", undefined, "more-of"); const cell = el("td"), dl = el("dl"); cell.colSpan = 6;
        for (const [k, v] of detailsOf(e)) dl.append(el("dt", k), el("dd", v));
        cell.append(dl); open.append(cell); tr.after(open);
      }
      b.setAttribute("aria-expanded", String(Boolean(open)));
    });
    return tr;
  }
  function people(entries) {
    for (const e of entries) if (e.person?.id && !known.has(e.person.id)) known.set(e.person.id, e.person.label);
    const now = form.person.value, l = [...known].sort((a, b) => a[1].localeCompare(b[1]));
    form.person.replaceChildren(new Option("Everyone in this list", ""), ...l.map(([id, label]) => new Option(label, id))); form.person.value = now;
  }
  /** Fetches until there are enough lines to show, the list ends, or it has looked back far enough for one click. */
  async function next(s) {
    $("count").textContent = "Loading…"; $("more").hidden = true;
    let steps = 0;
    while (s.ready.length < s.shown + SHOWN && !s.end && steps++ < DEEP) {
      const r = await fetch("/share/audit?" + queryOf(s.f, s.before), { headers: { accept: "application/json" } });
      if (s.turn !== turn) return;
      if (r.status === 401) return signIn();
      if (r.status === 403) return trouble("This list isn't open to your role.", "Your account has no activity list. If you need one, ask the person who manages access.");
      if (!r.ok) return trouble("The list can't be read right now.", "Reload the page in a minute.");
      const j = await r.json(); if (s.turn !== turn) return;
      if (!$("sees").textContent) $("sees").textContent = `You see: ${j.sees}.`;
      people(j.entries); s.looked += j.entries.length; s.end = j.entries.length < PAGE; s.before = j.entries.at(-1)?.id ?? s.before;
      for (const e of j.entries) if (wanted(e, s.f)) s.ready.push(e); else s.left++;
    }
    $("page").hidden = false;
    rows.append(...s.ready.slice(s.shown, s.shown + SHOWN).map(line)); s.shown = Math.min(s.ready.length, s.shown + SHOWN);
    $("wrap").hidden = !s.shown; $("more").hidden = s.end && s.shown >= s.ready.length;
    const oldest = s.ready[s.shown - 1], left = s.left ? ` ${s.left.toLocaleString("en-GB")} of the ${s.looked.toLocaleString("en-GB")} lines looked at don't fit your choices${s.f.programs ? "" : " or come from test programs"}.` : "";
    $("count").textContent = (s.shown ? `${s.shown.toLocaleString("en-GB")} lines, newest first, back to ${stamp.format(new Date(oldest.at))}.` : s.end ? "No lines fit these choices." : "Nothing found yet. Older lines may fit.") + left;
  }
  const again = () => { rows.replaceChildren(); state = { turn: ++turn, f: filters(), ready: [], shown: 0, looked: 0, left: 0, before: null, end: false }; run(); };
  const run = () => { const s = state; next(s).catch(() => { if (s.turn === turn) trouble("The list can't be read right now.", "Reload the page in a minute."); }); };
  form.addEventListener("change", again); form.addEventListener("submit", (e) => { e.preventDefault(); again(); }); $("more").addEventListener("click", run);
  // The bar says the role and the place, as everywhere in the app. A partner has no dashboards, and somebody without reports has no inbox.
  const bar = (long, place) => { const w = document.querySelector(".top .who-btn"); w.querySelector(".long").textContent = long; w.querySelector(".short").textContent = long; w.querySelector("small").textContent = place; };
  const noBoards = () => document.querySelectorAll('a[href$="#/dashboards"]').forEach((a) => a.remove());
  fetch("/share/me", { headers: { accept: "application/json" } }).then((r) => r.ok ? r.json() : null).then((j) => {
    if (!j?.me) { noBoards(); return bar("Signed in", ""); }
    bar(j.me.label.split(",")[0], j.me.area?.label ?? ""); if (j.me.role === "partner") noBoards();
  }).catch(() => {});
  countInbox(document.querySelector("[data-inbox]"));
  again();
}
function countInbox(a) { return fetch("/r/inbox/unread", { headers: { accept: "application/json" } }).then((r) => r.ok ? r.json() : {}).then(({ unread, none }) => { a.hidden = none === true; const b = a.querySelector("b"), n = Number.isInteger(unread) && unread > 0 ? unread : 0, word = a.querySelector("span").textContent; b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n || ""); a.setAttribute("aria-label", n ? `${word}, ${n} unread` : word); }).catch(() => {}); }
if (typeof document !== "undefined") start();

export { exact, stamp };
