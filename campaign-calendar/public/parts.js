// The building blocks of every page: one button, tag, card head, notice, timeline and so on, used everywhere.
// A new page is put together from these, so that it looks and works like the others. Colours are in style.css.

/** Builds an element. Text always goes in as text, never as HTML, because partners write it. */
export const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([k, v]) => {
    if (v === undefined || v === null || v === false) return;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className = v;
    else if (k === "value") node.value = v;
    else node.setAttribute(k, v === true ? "" : v);
  });
  node.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
};

/* ---------- icons ---------- */
/** Simple line drawings on a 24 by 24 grid. They repeat what the words beside them say, so screen readers skip them. */
const DRAWN = {
  // campaign types
  bednet: "M12 3v3M4 20c0-8 3-14 8-14s8 6 8 14zM9 20c0-6 1-11 3-14M15 20c0-6-1-11-3-14",
  malaria: "M10 20.2l10.2-10.2a4.4 4.4 0 0 0-6.2-6.2L3.8 14a4.4 4.4 0 0 0 6.2 6.2zM8.9 8.9l6.2 6.2",
  polio: "M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11zM9.5 14.5a2.6 2.6 0 0 0 2.5 2.5",
  measles: "M17.5 3l3.5 3.5M19.2 4.8L16 8M10 6l8 8M16 12l-7 7H5v-4l7-7M5 19l-2 2M10.5 9.500l1.500 1.500",
  vitamin: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.500v2.500M12 19v2.500M2.500 12H5M19 12h2.500M5.300 5.300L7 7M17 17l1.700 1.700M18.700 5.300L17 7M7 17l-1.700 1.700",
  deworming: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM6.500 6.500l11 11",
  mda: "M8 5a5 5 0 1 0 0 10A5 5 0 0 0 8 5zM3 10h10M16.500 12a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM13.700 18.800l5.600-5.600",
  nutrition: "M3 11h18a9 9 0 0 1-18 0zM9 7.500c-1.500-1.500 1.500-2.500 0-4.500M14.500 7.500c-1.500-1.500 1.500-2.500 0-4.500",
  cholera: "M3 7.500c3-3 6 3 9 0s6 3 9 0M3 12.500c3-3 6 3 9 0s6 3 9 0M3 17.500c3-3 6 3 9 0s6 3 9 0",
  hpv: "M12 3l8 3v5.500c0 5-3.500 8-8 9.500-4.500-1.500-8-4.500-8-9.500V6zM12 8.500v7M8.500 12h7",
  other: "M5 21V4M5 4h13l-3 4 3 4H5",
  // everything else
  alert: "M12 4L2.500 20h19zM12 10v4.500M12 17.200v.300", link: "M10 14a4 4 0 0 0 6 .500l3-3a4.200 4.200 0 0 0-6-6l-1.500 1.500M14 10a4 4 0 0 0-6-.500l-3 3a4.200 4.200 0 0 0 6 6l1.500-1.500",
  eye: "M2.500 12c2.500-4.500 5.700-6.500 9.500-6.500s7 2 9.500 6.500c-2.500 4.500-5.700 6.500-9.500 6.500S5 16.500 2.500 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", check: "M5 12.500l4.500 4.500L19 7.500", close: "M6 6l12 12M18 6L6 18", plus: "M12 5v14M5 12h14", info: "M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM12 11v5.500M12 7.500v.300",
  calendar: "M4 6h16v14H4zM4 10.500h16M8 3.500V7M16 3.500V7", list: "M9 6h11M9 12h11M9 18h11M4.500 6h.300M4.500 12h.300M4.500 18h.300", pin: "M12 21c5-5 7-8.200 7-11a7 7 0 0 0-14 0c0 2.800 2 6 7 11zM12 7.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z",
  overlap: "M9 5a6 6 0 1 0 0 12A6 6 0 0 0 9 5zM15 7a6 6 0 1 0 0 12 6 6 0 0 0 0-12z", heat: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z", people: "M9 5a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7zM2.500 20c.500-4 3-6 6.500-6s6 2 6.500 6M16 5.500a3.200 3.200 0 0 1 0 6.200M18 14.500c2 .800 3.200 2.500 3.500 5.500",
  chart: "M4 20h16M7 20v-7M12 20V6M17 20v-10", filter: "M4 6h16M7 12h10M10 18h4", upload: "M12 16V4M7 9l5-5 5 5M4 16v4h16v-4", bell: "M6 17V11a6 6 0 0 1 12 0v6l1.500 1.500h-15zM10 21h4", user: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.500 21c.500-4.500 3.500-7 7.500-7s7 2.500 7.500 7",
  left: "M14.500 5.500L8 12l6.500 6.500", right: "M9.500 5.500L16 12l-6.500 6.500", arrow: "M4 12h16M14 6l6 6-6 6", clock: "M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM12 7.500V12l3 2", print: "M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z", chat: "M4 20l1.300-4A8 8 0 1 1 8.500 19zM9 11h6M9 14h4",
  search: "M10.500 4a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM15.500 15.500L20 20", wand: "M4 20L14 10M16 3v4M14 5h4M19 10v3M17.500 11.500h3M9 4v2M8 5h2", file: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6", copy: "M9 9h11v11H9zM15 9V4H4v11h5", download: "M12 4v11M7 10.500l5 5 5-5M4 19.500h16", dots: "M5 12h.300M12 12h.300M19 12h.300",
};
const SVG = "http://www.w3.org/2000/svg";
export const icon = (name) => {
  const svg = document.createElementNS(SVG, "svg"), path = document.createElementNS(SVG, "path");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("class", "icon"); path.setAttribute("d", DRAWN[name] || DRAWN.other);
  svg.append(path);
  return svg;
};

/* ---------- campaign types ---------- */
/** Partners may type any category, so the words decide. Whatever fits none is "other". The order matters. */
const TYPES = [["bednet", /bednet|\bnets?\b|llin|itn/i], ["malaria", /malaria|chemoprevention|\bsmc\b/i], ["polio", /polio/i], ["measles", /measles|rubella/i], ["vitamin", /vitamin/i], ["deworming", /worm/i], ["mda", /mass drug|azithro|filaria|\bmda\b/i], ["nutrition", /nutrition/i], ["cholera", /cholera/i], ["hpv", /hpv|papilloma/i]];
export const typeOf = (category) => TYPES.find(([, words]) => words.test(category || ""))?.[0] || "other";
/** The coloured square that stands for a campaign type. */
export const typeTile = (category, size = "") => el("span", { class: `type t-${typeOf(category)} ${size}`, "aria-hidden": "true" }, icon(typeOf(category)));

/* ---------- small marks ---------- */
const SOURCES = { hcm: ["H", "HCM"], partner: ["P", "Partner"] };
/** Who planned it: a blue square for HCM, a purple circle for a partner. `named` adds the word. */
export const sourceMark = (kind, named = false) => el("span", { class: "source" }, el("b", { class: `mark ${kind}`, "aria-hidden": "true" }, SOURCES[kind][0]), named && SOURCES[kind][1]);
export const tag = (kind, text, name) => el("span", { class: `tag ${kind}` }, name && icon(name), text);
const STATUS_ICON = { planned: "calendar", confirmed: "check", completed: "check", cancelled: "close" };
export const statusTag = (status) => tag(`is-${status}`, status[0].toUpperCase() + status.slice(1), STATUS_ICON[status]);
/** What a campaign is doing today, from its status and its dates. A planned campaign does not run just because its first day has come. */
export const phaseOf = (c, today) => (["cancelled", "completed"].includes(c.status) || c.start > today ? c.status : c.status === "confirmed" ? (c.end >= today ? "running" : "ended") : c.end >= today ? "unconfirmed" : "unclosed");
const PHASES = { running: ["is-running", "Running", "clock"], ended: ["is-ended", "Ended", "check"], unconfirmed: ["proposed", "Start not confirmed", "alert"], unclosed: ["is-ended", "Ended, never confirmed", "alert"] };
export const phaseTag = (phase) => (PHASES[phase] ? tag(...PHASES[phase]) : statusTag(phase));
const NOTICE_ICON = { info: "info", good: "check", warn: "alert", bad: "alert" };
/** A message with a colour and an icon: info, good, warn or bad. */
export const notice = (kind, ...content) => el("div", { class: `notice ${kind}` }, icon(NOTICE_ICON[kind]), el("div", {}, content));

/* ---------- page parts ---------- */
export const pageHead = (title, lead, ...actions) => el("div", { class: "page-head" }, el("div", {}, el("h2", {}, title), lead && el("p", { class: "lead" }, lead)), actions.some(Boolean) && el("div", { class: "row screen-only" }, actions));
export const section = (title, { n = null, count = null, lead = null, id = null } = {}) => el("div", { class: "section", id }, el("h3", {}, n !== null && el("span", { class: "step" }, `${n}`), title, count !== null && el("span", { class: "count" }, String(count))), lead && el("p", { class: "muted" }, lead));
/** A number that does something: it opens, filters or jumps to what it counts. */
export const stat = ({ n, label, kind = "", name, pressed = null, onclick }) => el(onclick ? "button" : "div", { class: `stat ${kind}`, type: onclick && "button", "aria-pressed": pressed === null ? null : String(pressed), onclick }, el("span", { class: "stat-icon" }, icon(name)), el("strong", {}, String(n)), el("span", { class: "stat-label" }, label));
/** What to show, and what to do next, where there is nothing. */
export const empty = (name, title, text, ...actions) => el("div", { class: "empty" }, el("span", { class: "empty-icon" }, icon(name)), el("strong", {}, title), text && el("p", { class: "muted" }, text), actions.some(Boolean) && el("div", { class: "row" }, actions));
/** The one row of actions at the end of a card or pop-up. */
export const actions = (...content) => el("div", { class: "actions" }, content);

/* ---------- time ---------- */
const DAY = 86400000, dayNumber = (day) => Date.parse(`${day}T00:00:00Z`) / DAY;
export const daysIn = (a, b) => dayNumber(b) - dayNumber(a) + 1;
/**
 * Campaigns as bars on one line of time, with the days they share marked. The words around it say the same.
 * rows: [{start, end, kind}] where kind is a class, such as t-polio. shared: "clash" or "combine".
 */
export const timeline = (rows, shared, label) => {
  const first = Math.min(...rows.map((r) => dayNumber(r.start))), last = Math.max(...rows.map((r) => dayNumber(r.end))), all = last - first + 1;
  const place = (node, from, to) => { node.style.left = `${(100 * (from - first)) / all}%`; node.style.width = `${(100 * (to - from + 1)) / all}%`; return node; };
  const from = Math.max(...rows.map((r) => dayNumber(r.start))), to = Math.min(...rows.map((r) => dayNumber(r.end)));
  return el("div", { class: "timeline", "aria-hidden": "true" },
    shared && from <= to && place(el("span", { class: `shared ${shared}` }), from, to),
    rows.map((r) => el("div", { class: "lane" }, place(el("i", { class: `${r.kind} ${r.status || ""}` }), dayNumber(r.start), dayNumber(r.end)))),
    label && el("div", { class: "ends" }, label));
};
