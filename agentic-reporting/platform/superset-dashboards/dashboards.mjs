import { readFileSync } from "node:fs";
// What the dashboards hold. publish.mjs puts them in Superset. Measures are named as in the pack; their formulas come from it.
export const LIMITS = [0.7, 0.95]; // Low is under 70%, Moderate 70% to under 95%, High 95% and over
const COLOR = { low: "#B91900", moderate: "#9E5F00", high: "#00703C" }; // ui/shared/superset/digit-theme.json: colorError, colorWarning, colorSuccess
export const FROM_THEME = { low: "colorError", moderate: "colorWarning", high: "colorSuccess" };
/** The names readers know, from the one list of measures (the catalogue). None is typed here again, not in a title either. */
const LIST = JSON.parse(readFileSync(new URL("../../app/catalogue/catalogue.json", import.meta.url), "utf8")).measures;
export const NAMES = Object.fromEntries(["target_achievement", "treated", "treated_in_coverage", "treated_without_target", "target", "records", "not_treated", "stock_out_days", "target_gap"].map((k) => { const m = LIST.find((x) => x.key === k); if (!m?.label) throw new Error(`The catalogue has no name for ${k}`); return [k, m.label]; }));
const N = NAMES, ACHIEVED = N.target_achievement, achieved = ACHIEVED.toLowerCase();
const V1 = process.env.APP_URL ?? "http://127.0.0.1:8518";

const number = (id, name, metric, note, width = 4) => ({ id, name, table: "fact_performance", viz: "big_number_total", width, height: 22, note, params: { metric, y_axis_format: metric === "target_achievement" ? ".1%" : ",d", ...(width < 4 && name.length > 18 ? { header_font_size: 0.5, subheader_font_size: 0.15 } : { header_font_size: 0.4, subheader_font_size: 0.125 }), subheader: note } }); // a title of two lines leaves less room, so the number is set larger to look the same
const colours = (c = COLOR) => [["<", null, null, c.low, LIMITS[0]], ["≤ x <", LIMITS[0], LIMITS[1], c.moderate], ["≥", null, null, c.high, LIMITS[1]]].map(([operator, l, r, colorScheme, targetValue]) => ({ column: "target_achievement", operator, colorScheme, useGradient: false, objectFormatting: "TEXT_COLOR", ...(l === null ? { targetValue } : { targetValueLeft: l, targetValueRight: r }) }));
/** Superset orders a table by one thing only, so with equal numbers the places, and even which of them make the list, change between two openings. This is one
 *  order made of several: the number first, then the places from A to Z. It uses the names the query already gives, so no formula stands in it,
 *  but for "target": the table has a column of that name too, and DuckDB would take that one. SUM(target) is the saved metric, word for word. */
const inOrder = (metric, places, lowest) => ({ expressionType: "SQL", label: "In order", optionName: "metric_in_order", sqlExpression: `ROW(${lowest ? "" : "-"}${metric === "target" ? "SUM(target)" : metric}, ${places.join(", ")})` });
const table = (id, name, tab, places, metrics, o) => ({ id, name, table: tab, viz: "table", width: 6, height: 52, note: o.note, said: o.said, params: { query_mode: "aggregate", groupby: places, metrics, timeseries_limit_metric: inOrder(o.by ?? metrics[0], places, o.lowest), order_desc: false, row_limit: o.rows ?? 10, table_timestamp_format: "%Y-%m-%d", show_cell_bars: false, color_pn: false, align_pn: false, server_pagination: false, include_search: false, conditional_formatting: metrics.includes("target_achievement") ? colours() : [], column_config: { ...(places.includes("lga") ? { lga: { customColumnName: "District" } } : {}), target_achievement: { d3NumberFormat: ".1%" }, target_gap: { d3NumberFormat: ",d" }, target: { d3NumberFormat: ",d" }, records: { d3NumberFormat: ",d" }, not_treated: { d3NumberFormat: ",d" } }, ...(o.where ? { only: o.where } : {}) } });
const wide = (...a) => ({ ...table(...a), width: 12 });
const bars = (id, name, x, metrics, o = {}) => ({ id, name, table: "fact_performance", viz: "echarts_timeseries_bar", width: o.width ?? 6, height: o.height ?? 52, note: o.note, params: { x_axis: x, metrics, groupby: [], y_axis_format: o.format ?? ".0%", rich_tooltip: true, show_legend: metrics.length > 1, show_value: !o.time, truncateYAxis: true, y_axis_bounds: [0, null], row_limit: 1000, color_scheme: "digit", x_axis_title: "", y_axis_title: "", stack: o.stack ?? null, ...(o.time ? { time_grain_sqla: "P1D", x_axis_time_format: "%d %b", tooltipTimeFormat: "%d %b %Y" } : { x_axis_sort_asc: true, x_axis_sort: x, xAxisForceCategorical: true }) } });

export const DAY_CHART = `${ACHIEVED} by day`, SILENT = "Health facilities with no records on one day or more";
/** Stands right under the numbers, on the page and in the PDF, where the small line under a number does not appear. */
export const KEY = (partner) => `### How to read ${achieved}\n${partner ? `**${ACHIEVED}** is the share of the target that was treated, for what is chosen in the filters. ` : `**${ACHIEVED}** is “${N.treated_in_coverage}” ÷ “${N.target}”, for what is chosen in the filters. Facilities without a target are not in it; what they treated is in “${N.treated_without_target}”. `}**Treated** counts treatments given, or households given nets.\n\n**Low** (red) is under 70%. **Moderate** (brown) is 70% to under 95%. **High** (green) is 95% and over.`;
const DATES = "To choose dates, pick a cycle and its campaign days: every day you pick counts, the last one too. {days} The calendar, the last filter, does not count its end date.";
/** The three numbers belong together: treated ÷ target is the target achievement. What was treated where no target was set stands beside them (`outside`), on
 *  the pages for the campaign's own staff. */
const top = (note, outside) => { const w = outside ? 3 : 4; return [number("coverage", ACHIEVED, "target_achievement", note.coverage, w), number("treated", N.treated_in_coverage, "treated_in_coverage", note.treated, w), number("target", "Target", "target", note.target, w), ...(outside ? [number("outside", N.treated_without_target, "treated_without_target", note.outside, w)] : [])]; };
const PEOPLE = { coverage: "treated ÷ target", treated: "in facilities that have a target", target: "each child counts once per cycle", outside: `on top of that, not in ${achieved}` };
/** Some of the parts, each across the whole page, with their heights. */
const pick = (charts, heights) => Object.entries(heights).map(([id, height]) => { const c = charts.find((x) => x.id === id); return { ...c, width: 12, height, params: { ...c.params, ...(c.params.subheader ? { header_font_size: 0.5, subheader_font_size: 0.27 } : {}) } }; });
const internal = (places, lowest, silent) => [
  ...top(PEOPLE, true),
  wide("lowest", lowest, "fact_performance", places, ["target_achievement", "target_gap", "target"], { by: "target_achievement", lowest: true, said: `### Places without records\nThey are not ranked: see “${SILENT}”.`, note: `The ten with the lowest ${achieved}. Places without a target have none.` }),
  bars("by_cycle", `${ACHIEVED} by cycle`, "cycle", ["target_achievement"], { width: 12, height: 40, note: "Bed nets has a single round." }),
  bars("by_day", DAY_CHART, "date", ["target_achievement"], { time: true, width: 12, height: 44, note: "Treated that day ÷ that day's target. The gaps are the weeks between cycles." }),
  wide("stock", "Health facilities by days out of stock", "fact_stock_day", ["lga", "facility", "product"], ["stock_out_days"], { where: ["stock_level", "3 Health facility"], note: "Days that ended with none of the product, most first. 0 means it never ran out." }),
  wide("silent", SILENT, "fact_performance", silent, ["target"], { where: ["day_status", "Not reported"], rows: 50, note: "Facilities with a target but no visit record on one day or more, and the target of those days. An empty list means every facility sent records. Phones that never synced look the same as no visits." }),
];
/** Superset asks only for the charts of the open tab, so the first one holds what is read first. The list of silent facilities needs the chart by day beside it (publish.mjs, EMPTY). */
const TABS = [{ id: "overview", name: "Overview", charts: ["coverage", "treated", "target", "outside", "lowest"] }, { id: "time", name: "Cycles, days and missing records", charts: ["by_cycle", "by_day", "silent"] }, { id: "stock", name: "Stock", charts: ["stock"] }];
const f = (name, column, table, more = {}) => ({ name, column, table, ...more });
/** A filter's own id. Saved links and views name it, so when only the word on the filter changes, `key` keeps the id as it was. */
export const filterId = (d, name) => `NATIVE_FILTER-${d.id}-${(d.filters.find((x) => x.name === name)?.key ?? name).toLowerCase().replace(/\W+/g, "-")}`;
const common = [f("Campaign", "campaign", "fact_performance", { one: "SMC 2026", help: "One at a time: the targets of two campaigns can't be added up." }), f("Cycle", "cycle", "fact_performance", { under: ["Campaign"] })];
const day = f("Campaign day", "campaign_day", "fact_performance", { under: ["Campaign", "Cycle"], help: "Every day you pick counts. Pick a cycle too, or you get that day of every cycle." });
const calendar = { name: "Calendar (end not counted)", dates: true, line: "To include 5 July, choose 6 July as the end.", help: "To include 5 July, choose 6 July as the end. Campaign day is easier." };

export const DASHBOARDS = [
  { id: "campaign-results", title: "Campaign results", version: "national", tabs: TABS, charts: internal(["state", "lga"], "Ten lowest districts", ["state", "lga", "facility", "cycle"]), filters: [...common, day, f("State", "state", "fact_performance", { under: ["Campaign"] }), f("District", "lga", "fact_performance", { key: "lga", under: ["Campaign", "State"] }), calendar], words: DATES },
  { id: "my-area", title: "My area", version: "internal", tabs: TABS, charts: internal(["lga", "ward", "facility"], "Ten lowest health facilities", ["lga", "ward", "facility", "cycle"]), filters: [...common, day, f("District", "lga", "fact_performance", { key: "lga", under: ["Campaign"] }), f("Ward", "ward", "fact_performance", { under: ["Campaign", "District"] }), f("Health facility", "facility", "fact_performance", { under: ["Campaign", "Ward"] }), calendar], words: `You see only the places you look after. ${DATES}` },
  // Supervisors have their own datasets, without the whole district's result. Every part is full width, so it reads on a phone.
  { id: "my-ward", title: "My ward", version: "supervisor", phone: true, tabs: TABS.slice(0, 2).map((t) => (t.id === "time" ? { ...t, name: "Days and missing records" } : t)), charts: pick(internal(["community"], "Ten lowest communities", ["facility", "community", "cycle"]), { coverage: 16, treated: 16, outside: 16, lowest: 44, by_day: 36, silent: 36 }), filters: [...common, day, f("Community", "community", "fact_performance", { under: ["Campaign"] }), calendar], words: `You see only the ward you look after. ${DATES}` },
  { id: "partner-summary", title: "Partner summary", version: "partner", table: "hcm_partner_totals", charts: [
    number("coverage", ACHIEVED, "target_achievement", "of the target was treated", 6), number("target", "Target", "target", PEOPLE.target, 6),
    table("lowest", "Ten lowest districts", "fact_performance", ["state", "lga"], ["target_achievement", "target"], { by: "target_achievement", lowest: true, note: `The ten with the lowest ${achieved}.` }),
    bars("by_cycle", `${ACHIEVED} by cycle`, "cycle", ["target_achievement"], { note: "Bed nets has a single round." }),
  ], filters: [...common, f("State", "state", "fact_performance", { under: ["Campaign"] }), f("District", "lga", "fact_performance", { key: "lga", under: ["Campaign", "State"] })],
    words: `This page shows the target and the ${achieved}, for each cycle and district. Other numbers are not shown to partners.\n\n"Make a report" doesn't work here yet. [Open your ready-made partner report](${V1}/?template=t_partner-summary) instead.` },
];
