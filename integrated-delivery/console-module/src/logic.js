/* The parts of the screens that need no browser and no React: text, sums, map geometry, menu entries,
   remembered choices. Kept free of imports so `npm test` can run them with plain Node. */

/* ---- text ---- */
export const pct = (v) => (v === null || v === undefined ? "–" : Math.round(v * 100) + "%");
export const short = (id) => (id.length > 14 ? id.slice(0, 6) + "…" + id.slice(-4) : id);
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;
export const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const niceDay = (iso) => new Date(iso + "T00:00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
export const words = (code) => { const s = String(code).replace(/_/g, " ").toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };

/* HCM's own rule text, said in plain words. Anything unrecognised is shown as written. */
export function ruleText(rule) {
  const c = String(rule.condition || "").replace(/\s+/g, "");
  let who = c || "Everyone";
  let m = c.match(/^(\d+)<=age<(\d+)$/);
  if (m) who = `Age ${m[1]} to ${m[2] - 1} months`;
  else if ((m = c.match(/^(\d+)<=ageandage<=(\d+)$/))) who = `Age ${m[1]} to ${m[2]} months`;
  else if ((m = c.match(/^memberCount>=(\d+)andmaxCount<=(\d+)$/))) who = `Households of ${m[1]} to ${m[2]} people`;
  else if ((m = c.match(/^memberCount>=(\d+)$/))) who = `Households of ${m[1]} or more people`;
  const amount = typeof rule.quantity === "number" ? `× ${rule.quantity}` : `, quantity by formula ${rule.quantity}`;
  return `${who}: ${rule.product || ""} ${amount}`;
}

/* ---- remembered choices: kept for the browser session, under the names the plain pages use ---- */
export const choiceKey = (name) => "id." + name;
export function readChoice(storage, name, initial = null) {
  try { return storage.getItem(choiceKey(name)) || initial; } catch (e) { return initial; }
}
export function writeChoice(storage, name, value) {
  try {
    if (value) storage.setItem(choiceKey(name), value); else storage.removeItem(choiceKey(name));
  } catch (e) { /* storage switched off: the choice lasts until the page is left */ }
}
/* A remembered single-programme view is dropped when that programme is no longer there. */
export const shownView = (remembered, names) => (remembered !== "combined" && !names[remembered] ? "combined" : remembered);

/* ---- supervisor: cells ---- */
export function cellLines(c, name) {
  return [
    `Cell ${c.cell}`,
    ...c.boundaries.map((b) => `${name[b.programme_id] || b.programme_id}: ${b.code}`),
    `${plural(c.households, "household")} in the demo set`,
    `Tasks: ${c.tasks.planned} planned, ${c.tasks.delivered} delivered, ${c.tasks.not_placed} not placed`,
  ];
}

/* Totals for the cells covered by one programme, by two, and so on. */
export function cellsByProgrammeCount(cells) {
  const byCount = {};
  for (const c of cells) {
    const k = c.programmes.length;
    byCount[k] = byCount[k] || { cells: 0, households: 0, planned: 0, delivered: 0, not_placed: 0 };
    byCount[k].cells++;
    byCount[k].households += c.households;
    for (const f of ["planned", "delivered", "not_placed"]) byCount[k][f] += c.tasks[f];
  }
  return byCount;
}

/* Cell outlines ([lon, lat] corners) as SVG polygon points in a drawing `width` wide. Cells only: no household positions. */
export function mapShapes(cells, width = 640, margin = 8) {
  if (!cells.length) return null;
  const kx = Math.cos(cells[0].outline[0][1] * Math.PI / 180);
  const pts = cells.flatMap((c) => c.outline.map(([lon, lat]) => [lon * kx, -lat]));
  const minX = Math.min(...pts.map((p) => p[0])), maxX = Math.max(...pts.map((p) => p[0]));
  const minY = Math.min(...pts.map((p) => p[1])), maxY = Math.max(...pts.map((p) => p[1]));
  const s = (width - 2 * margin) / (maxX - minX || 1);
  const H = Math.max(120, (maxY - minY) * s + 2 * margin);
  return {
    W: width, H,
    polygons: cells.map((c) => ({
      cell: c,
      points: c.outline.map(([lon, lat]) => `${((lon * kx - minX) * s + margin).toFixed(1)},${((-lat - minY) * s + margin).toFixed(1)}`).join(" "),
    })),
  };
}

/* ---- worker ---- */
/* Whose list and which day to show: the remembered worker and day when they still exist, otherwise the first
   worker with visits and their next day with work. */
export function pickWorkerDay(workers, worker, day, today) {
  if (!workers.length) return { withWork: [], me: null, days: [], on: null };
  const withWork = workers.filter((w) => Object.keys(w.visits_by_day).length);
  const me = workers.find((w) => w.id === worker) || withWork[0] || workers[0];
  const days = Object.keys(me.visits_by_day).sort();
  const on = days.includes(day) ? day : days.find((d) => d >= today) || days[0] || null;
  return { withWork, me, days, on };
}

export function visitProgress(visits) {
  const all = visits.flatMap((v) => v.tasks);
  return {
    all,
    done: all.filter((t) => t.state === "DONE").length,
    next: visits.find((v) => v.tasks.some((t) => t.state !== "DONE")),
    programmes: new Set(all.map((t) => t.programme_id)).size,
  };
}

/* ---- the way in: home card and side menu ---- */
export const SCREENS = [
  { code: "programme", name: "Programme desk", title: "Programme desk" },
  { code: "supervisor", name: "Supervisor", title: "Supervisor" },
  { code: "worker", name: "Worker", title: "My visits" },
  { code: "supply", name: "Supply", title: "Supply" },
];
export const MENU_GROUP = "INTEGRATED_DELIVERY";
export const screenKey = (code) => `IDEL_${code.toUpperCase()}`;
export const screenPathIn = (contextPath, code) => `/${contextPath || "console"}/employee/project/integrated-delivery/${code}`;

/* Labels are written here, not stored as translation records. The shell looks them up by these keys. */
export const MENU_TEXT = {
  [MENU_GROUP]: "Integrated delivery",
  [`${MENU_GROUP}_CARD_HEADER`]: "Integrated delivery",
  [`MODULE_CARD_DESC_${MENU_GROUP}`]: "Plan and follow deliveries across programmes",
  ...Object.fromEntries(SCREENS.flatMap((s) => [[screenKey(s.code), s.name], [`${MENU_GROUP}_LINK_${screenKey(s.code)}`, s.name]])),
};

/* One home-card link and one side-menu entry per screen, in the shape the console's access service returns. */
export const menuEntries = (contextPath) => SCREENS.flatMap((s, i) => {
  const common = {
    displayName: screenKey(s.code), navigationURL: screenPathIn(contextPath, s.code), enabled: true, orderNumber: 900 + i,
    serviceCode: "idel", path: `${MENU_GROUP}.${screenKey(s.code)}`, leftIcon: "ListAlt",
  };
  return [
    { ...common, id: `idel-card-${s.code}`, url: "card", parentModule: MENU_GROUP },
    { ...common, id: `idel-menu-${s.code}`, url: "url" },
  ];
});

/* The access answer with our entries added. They are added for every signed-in user, whatever HCM returned for
   the user's roles: a list, an empty list, or nothing at all. While the answer is still loading it is left alone. */
export function withMenuEntries(result, extra) {
  if (result?.isLoading) return result;
  const actions = Array.isArray(result?.data?.actions) ? result.data.actions : [];
  return { ...(result || {}), isLoading: false, data: { ...(result?.data || {}), actions: [...actions, ...extra] } };
}

/* Clearing all requests needs the service's access key, which these screens never hold. So the button is
   offered only where the service asks for no key at all. */
export const canClearAll = (health) => !!(health && health.reset_allowed && !health.access_key_needed);
