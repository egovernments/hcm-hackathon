// "Look closer" against a running copy with made-up people: every place of every campaign adds up, each person stays in their own area, partners get nothing.
//   APP=http://127.0.0.1:<port> node test/drill-data.mjs            Reads only.
const APP = process.env.APP ?? "http://127.0.0.1:18587", REPORTS = (process.env.REPORTS ?? "smc-2026,bed-nets-2026").split(","); let bad = 0; const ok = (what, good, more = "") => { if (!good) bad++; console.log(good ? "ok  " : "FAIL", what, good ? "" : more); };
const get = async (who, report, view, at = []) => { const r = await fetch(`${APP}/r/${report}?drill=${view}${at.length ? "&place=" + at.map(encodeURIComponent).join("/") : ""}`, { headers: { cookie: "cr_as=" + who } }), t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = null; } return { status: r.status, d, t }; };
const TOP = { national: 0, state: 1, analyst: 1, district: 2, supervisor: 3 }, ALLOWED = new Set("view at kind figure list sum adds words source name level trail campaign from upTo readAt page why target done records share short none unseen outside day unit table fields filters time dimension value same said around text where more ask step label count".split(" "));
const keys = (x, out = new Set()) => { if (Array.isArray(x)) x.forEach((y) => keys(y, out)); else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) { out.add(k); keys(v, out); } return out; };
for (const report of REPORTS) {
  const whole = {}; for (const who of Object.keys(TOP)) {
    const seen = [], odd = [], strange = new Set(); let none = 0;
    async function down(at, from) {
      const a = await get(who, report, "places", at); if (a.status !== 200) { odd.push(`${at.join("/")}: ${a.status}`); return; } const d = a.d; for (const k of keys(d)) if (!ALLOWED.has(k)) strange.add(k);
      if (!d.adds) odd.push(`${d.at.join("/")} does not add up`); if (from && (Math.abs((from.target ?? 0) - (d.figure.target ?? 0)) > .5 || Math.abs((from.done ?? 0) - (d.figure.done ?? 0)) > .5)) odd.push(`${at.join("/")} is not what the level above said`);
      if (d.page && !d.page.same) odd.push(`${at.join("/")} differs from the page`); for (const x of [d.figure, ...d.list]) if (!x.records) { none++; if (x.share !== null || x.none !== "records") odd.push(`${d.at.join("/")}: a share without records`); }
      seen.push(d.at.join("/")); if (d.kind === "day") return; const l = [...d.list]; for (let i = 0; i < l.length; i += 4) await Promise.all(l.slice(i, i + 4).map((x) => down([...d.at, x.name], x)));
    }
    const top = await get(who, report, "places"); if (top.status === 404 && /nothing to show for your area/i.test(top.t) && !/\d{2,}/.test(top.t)) { ok(`${report} ${who}: did not run in their area, and it says so`, true); continue; }
    if (top.status !== 200) { ok(`${report} ${who} opens`, false, top.t.slice(0, 120)); continue; }
    whole[who] = top.d; await down([]); ok(`${report} ${who}: ${seen.length} places add up, ${none} lines without records are said so`, !odd.length, odd.slice(0, 5).join("; ")); ok(`${report} ${who}: only the known fields`, !strange.size, [...strange].join());
    ok(`${report} ${who}: starts at the top of their own area`, top.d.trail[0].at.length === TOP[who] && seen.every((x) => x.split("/").slice(0, TOP[who]).join("/") === top.d.trail[0].at.join("/") || !TOP[who]), JSON.stringify(top.d.trail)); whole[who].places = seen;
    const at = TOP[who] < 2 && top.d.list[0] ? [...top.d.at, top.d.list[0].name] : top.d.at, rows = await get(who, report, "rows", at); ok(`${report} ${who}: rows by facility and day add up`, rows.status === 200 && rows.d.adds && rows.d.list.every((x) => x.name && /^\d{4}-\d\d-\d\d$/.test(x.day)), rows.t.slice(0, 160));
  }
  for (const who of ["state", "analyst", "district", "supervisor"]) { if (!whole[who] || !whole.national) continue; const own = whole[who].trail[0].at.join("/"), out = whole.national.places.filter((x) => x && x !== own && !x.startsWith(own + "/")).filter((_x, i, l) => i % Math.ceil(l.length / 12) === 0), leaks = [];
    for (const x of out) for (const view of ["places", "days", "rows"]) { const a = await get(who, report, view, x.split("/")); if (a.status !== 404 || /\d{2,}/.test(a.t) || a.t.includes(x.split("/").at(-1))) leaks.push(`${x} ${view} ${a.status}`); } ok(`${report} ${who}: ${out.length} places outside give 404, no name, no figure`, out.length > 0 && !leaks.length, leaks.slice(0, 4).join("; ")); }
  for (const at of [[], ["Zemebodor"], ["Zemebodor", "Belepim"], ["Zemebodor", "Belepim", "Triavizu"]]) for (const view of ["places", "days", "rows"]) { const a = await get("partner", report, view, at); if (a.status !== 403 && a.status !== 404 || /\d{2,}/.test(a.t)) ok(`${report} partner ${at.join("/")} ${view}`, false, a.status + a.t.slice(0, 120)); }
  const page = await (await fetch(`${APP}/r/${report}`, { headers: { cookie: "cr_as=partner" } })).text(); ok(`${report} partner: no answer at any level, no marker in the page`, !/data-drill="/.test(page));
}
for (const v of ["households", "facility", "children", "rows%2C", "__proto__"]) { const a = await get("national", REPORTS[0], v); if (a.status !== 400) ok("other steps are refused: " + v, false, a.status); } ok("other steps are refused", true);
console.log(bad ? bad + " FAILED" : "all ok"); process.exit(bad ? 1 : 0);
