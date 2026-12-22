// What the dashboards hold. publish.mjs puts them in Superset. Measures are named as in the pack; their formulas come from it.
export const LIMITS = [0.7, 0.95]; // Low is under 70%, Moderate 70% to under 95%, High 95% and over
const COLOR = { low: "#B91900", moderate: "#9E5F00", high: "#00703C" }; // ui/shared/superset/digit-theme.json: colorError, colorWarning, colorSuccess
export const FROM_THEME = { low: "colorError", moderate: "colorWarning", high: "colorSuccess" };
/** The names the app uses. */
export const NAMES = { target_achievement: "Coverage", treated: "Treated", target: "Target", records: "Visit records", not_treated: "Not treated", stock_out_days: "Days out of stock", target_gap: "Still to reach" };
const V1 = process.env.APP_URL ?? "http://127.0.0.1:8518";

const number = (id, name, metric, note, width = 4) => ({ id, name, table: "fact_performance", viz: "big_number_total", width, height: 22, note, params: { metric, y_axis_format: metric === "target_achievement" ? ".1%" : ",d", header_font_size: 0.4, subheader_font_size: 0.125, subheader: note } });
const colours = (c = COLOR) => [["<", null, null, c.low, LIMITS[0]], ["≤ x <", LIMITS[0], LIMITS[1], c.moderate], ["≥", null, null, c.high, LIMITS[1]]].map(([operator, l, r, colorScheme, targetValue]) => ({ column: "target_achievement", operator, colorScheme, useGradient: false, objectFormatting: "TEXT_COLOR", ...(l === null ? { targetValue } : { targetValueLeft: l, targetValueRight: r }) }));
const table = (id, name, tab, places, metrics, o) => ({ id, name, table: tab, viz: "table", width: 6, height: 52, note: o.note, said: o.said, params: { query_mode: "aggregate", groupby: places, metrics, timeseries_limit_metric: o.by ?? metrics[0], order_desc: !o.lowest, row_limit: o.rows ?? 10, table_timestamp_format: "%Y-%m-%d", show_cell_bars: false, color_pn: false, align_pn: false, server_pagination: false, include_search: false, conditional_formatting: metrics.includes("target_achievement") ? colours() : [], column_config: { target_achievement: { d3NumberFormat: ".1%" }, target_gap: { d3NumberFormat: ",d" }, target: { d3NumberFormat: ",d" }, records: { d3NumberFormat: ",d" }, not_treated: { d3NumberFormat: ",d" } }, ...(o.where ? { only: o.where } : {}) } });
const bars = (id, name, x, metrics, o = {}) => ({ id, name, table: "fact_performance", viz: "echarts_timeseries_bar", width: o.width ?? 6, height: o.height ?? 52, note: o.note, params: { x_axis: x, metrics, groupby: [], y_axis_format: o.format ?? ".0%", rich_tooltip: true, show_legend: metrics.length > 1, show_value: !o.time, truncateYAxis: true, y_axis_bounds: [0, null], row_limit: 1000, color_scheme: "digit", x_axis_title: "", y_axis_title: "", stack: o.stack ?? null, ...(o.time ? { time_grain_sqla: "P1D", x_axis_time_format: "%d %b", tooltipTimeFormat: "%d %b %Y" } : { x_axis_sort_asc: true, x_axis_sort: x, xAxisForceCategorical: true }) } });

export const DAY_CHART = "Coverage of each day's target", SILENT = "Health facilities with no records on one day or more";
const HOW = "**Coverage** is treated ÷ target, for what is chosen in the filters. Facilities without a target are not in it.";
export const KEY = "Status of coverage: **Low** (red) is under 70%. **Moderate** (brown) is 70% to under 95%. **High** (green) is 95% and over.";
const DATES = "To choose dates, pick a cycle and its campaign days: every day you pick counts, the last one too. {days} The calendar, the last filter, does not count its end date.";
const top = (note) => [number("coverage", "Coverage", "target_achievement", note.coverage), number("treated", "Treated", "treated", note.treated), number("target", "Target", "target", note.target)];
const PEOPLE = { coverage: "treated ÷ target, in facilities with a target", treated: "treatments given, or households given nets", target: "each child counts once per cycle" };
/** Some of the parts, each across the whole page, with their heights. */
const pick = (charts, heights) => Object.entries(heights).map(([id, height]) => { const c = charts.find((x) => x.id === id); return { ...c, width: 12, height, params: { ...c.params, ...(c.params.subheader ? { header_font_size: 0.5, subheader_font_size: 0.27 } : {}) } }; });
const internal = (places, lowest, silent) => [
  ...top(PEOPLE),
  table("lowest", lowest, "fact_performance", places, ["target_achievement", "target_gap", "target"], { by: "target_achievement", lowest: true, said: `Places without records are not ranked: see “${SILENT}”.`, note: "The ten with the lowest coverage. Places without a target have no coverage." }),
  bars("by_cycle", "Coverage by cycle", "cycle", ["target_achievement"], { note: "Bed nets has a single round." }),
  bars("by_day", DAY_CHART, "date", ["target_achievement"], { time: true, width: 12, height: 44, note: "Treated that day ÷ that day's target. The gaps are the weeks between cycles." }),
  table("stock", "Health facilities by days out of stock", "fact_stock_day", ["lga", "facility", "product"], ["stock_out_days"], { where: ["stock_level", "3 Health facility"], note: "Days that ended with none of the product, most first. 0 means it never ran out." }),
  table("silent", SILENT, "fact_performance", silent, ["target"], { where: ["day_status", "Not reported"], rows: 50, note: "Facilities with a target but no visit record on one day or more, and the target of those days. An empty list means every facility sent records. Phones that never synced look the same as no visits." }),
];
const f = (name, column, table, more = {}) => ({ name, column, table, ...more });
const common = [f("Campaign", "campaign", "fact_performance", { one: "SMC 2026", help: "One at a time: the targets of two campaigns can't be added up." }), f("Cycle", "cycle", "fact_performance", { under: ["Campaign"] })];
const day = f("Campaign day", "campaign_day", "fact_performance", { under: ["Campaign", "Cycle"], help: "Every day you pick counts. Pick a cycle too, or you get that day of every cycle." });
const calendar = { name: "Calendar (end not counted)", dates: true, line: "To include 5 July, choose 6 July as the end.", help: "To include 5 July, choose 6 July as the end. Campaign day is easier." };

export const DASHBOARDS = [
  { id: "campaign-results", title: "Campaign results", version: "national", charts: internal(["state", "lga"], "Ten lowest LGAs", ["state", "lga", "facility", "cycle"]), filters: [...common, day, f("State", "state", "fact_performance", { under: ["Campaign"] }), f("LGA", "lga", "fact_performance", { under: ["Campaign", "State"] }), calendar], words: `${HOW} ${DATES}` },
  { id: "my-area", title: "My area", version: "internal", charts: internal(["lga", "ward", "facility"], "Ten lowest health facilities", ["lga", "ward", "facility", "cycle"]), filters: [...common, day, f("LGA", "lga", "fact_performance", { under: ["Campaign"] }), f("Ward", "ward", "fact_performance", { under: ["Campaign", "LGA"] }), f("Health facility", "facility", "fact_performance", { under: ["Campaign", "Ward"] }), calendar], words: `You see only the places you look after. ${HOW} ${DATES}` },
  // Supervisors have their own datasets, without the whole LGA's result. Every part is full width, so it reads on a phone.
  { id: "my-ward", title: "My ward", version: "supervisor", phone: true, charts: pick(internal(["community"], "Ten lowest communities", ["facility", "community", "cycle"]), { coverage: 16, treated: 16, lowest: 44, by_day: 36, silent: 36 }), filters: [...common, day, f("Community", "community", "fact_performance", { under: ["Campaign"] }), calendar], words: `You see only the ward you look after. ${HOW} ${DATES}` },
  { id: "partner-summary", title: "Partner summary", version: "partner", table: "hcm_partner_totals", charts: [
    ...top(PEOPLE),
    table("lowest", "Ten lowest LGAs", "fact_performance", ["state", "lga"], ["target_achievement", "treated", "target"], { by: "target_achievement", lowest: true, note: "The ten with the lowest coverage." }),
    bars("by_cycle", "Coverage by cycle", "cycle", ["target_achievement"], { note: "Bed nets has a single round." }),
    bars("visits", "Visits by cycle", "cycle", ["treated", "not_treated"], { format: ",d", stack: "Stack", note: "Treated and not treated add up to all visit records." }),
    table("fewest", "LGAs with the fewest visit records", "fact_performance", ["state", "lga"], ["records", "target"], { by: "records", lowest: true, note: "An LGA that sent no records shows 0." }),
  ], filters: [...common, f("State", "state", "fact_performance", { under: ["Campaign"] }), f("LGA", "lga", "fact_performance", { under: ["Campaign", "State"] })],
    words: `${HOW} These are totals for each cycle and LGA, so there are no dates to choose; stock is not shared with partners. Counts that could point to fewer than ten people or to a single facility are left empty.\n\n"Make a report" doesn't work here yet. [Open your ready-made partner report](${V1}/?template=t_partner-summary) instead.` },
];
