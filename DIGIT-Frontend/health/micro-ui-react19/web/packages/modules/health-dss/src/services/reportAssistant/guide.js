/** What the card of a report opens with: a question it answers, what the service found, and choices that work in it. */
import { RA } from "../../configs/reportAssistant/keys";
import { fill, focusArea, headline, worthShowing } from "./insights";
import { runnable, withColumns } from "./reportSpec";
import { nextShown, notLast } from "./shown";

const HOOKS = {
  COVERAGE_BY_BOUNDARY: [RA.HOOK_BEHIND, RA.HOOK_GAP, RA.HOOK_NEARLY],
  STOCK_RECONCILIATION: [RA.HOOK_RUNS_OUT, RA.HOOK_EMPTY, RA.HOOK_STOCK_WENT],
  STOCK_MOVEMENTS: [RA.HOOK_MOVED, RA.HOOK_ARRIVED],
  BENEFICIARY_LIST: [RA.HOOK_MISSED, RA.HOOK_REACHED],
  BENEFICIARY_COHORT: [RA.HOOK_CAME_BACK, RA.HOOK_DROPPED],
  HOUSEHOLD_LIST: [RA.HOOK_WAITING, RA.HOOK_HOMES],
  USER_PERFORMANCE: [RA.HOOK_HELP, RA.HOOK_SPREAD],
  DATA_QUALITY_EXCEPTIONS: [RA.HOOK_SECOND_LOOK, RA.HOOK_OUT_OF_PLACE],
  SYNC_STATUS: [RA.HOOK_QUIET, RA.HOOK_ON_THE_WAY],
  SUPERVISION_CHECKLIST: [RA.HOOK_VISITS, RA.HOOK_FOLLOW_UP],
};
const ANY_REPORT = [RA.HOOK_ANY, RA.HOOK_ANY_OTHER];

/** The questions a finding answers, and the report it is about. */
const FOUND = {
  BOUNDARIES_BEHIND_TARGET: { template: "COVERAGE_BY_BOUNDARY", hooks: [RA.HOOK_BEHIND, RA.HOOK_GAP] },
  FORECAST_TO_TARGET: { template: "COVERAGE_BY_BOUNDARY", hooks: [RA.HOOK_IN_TIME, RA.HOOK_HEADING] },
  STOCK_RISK: { template: "STOCK_RECONCILIATION", hooks: [RA.HOOK_RUNS_OUT, RA.HOOK_EMPTY] },
};

const rows = (key, label, column, op, value) => ({ key, label, column, rowFilter: { column, op, value } });
const only = (key, label, filter, value) => ({ key, label, filter, value });
const order = (key, label, column, dir) => ({ key, label, column, sort: [{ key: column, dir }] });

/** Every choice there is, in the service's own codes. A report offers those whose column or filter it has. */
const TILES = [
  rows("BELOW_80", RA.TILE_BELOW_80, "coverage_pct", "LT", 80),
  rows("SHORT", RA.TILE_SHORT, "gap", "GT", 0),
  rows("REACHED", RA.TILE_REACHED, "coverage_pct", "GE", 100),
  rows("BELOW_50", RA.TILE_BELOW_50, "coverage_pct", "LT", 50),
  rows("HOMES_BELOW_80", RA.TILE_BELOW_80, "pct_household_distributed", "LT", 80),
  rows("HOMES_BELOW_50", RA.TILE_BELOW_50, "pct_household_distributed", "LT", 50),
  rows("NONE_LEFT", RA.TILE_NONE_LEFT, "in_hand", "LE", 0),
  rows("IN_TRANSIT", RA.TILE_IN_TRANSIT, "in_transit", "GT", 0),
  rows("LOST", RA.TILE_LOST, "lost", "GT", 0),
  rows("FAST", RA.TILE_FAST, "minutes_over_threshold", "GT", 0),
  rows("CLOSE", RA.TILE_CLOSE, "cluster_pct", "GT", 50),
  rows("NOTHING_SENT", RA.TILE_NOTHING_SENT, "records_synced", "LE", 0),
  only("NOT_TREATED", RA.TILE_NOT_TREATED, "administration_status", "NOT_ADMINISTERED"),
  only("REFERRED", RA.TILE_REFERRED, "administration_status", "BENEFICIARY_REFERRED"),
  only("CLOSED", RA.TILE_CLOSED, "administration_status", "CLOSED_HOUSEHOLD"),
  only("REFUSED", RA.TILE_REFUSED, "administration_status", "BENEFICIARY_REFUSED"),
  only("NOT_DELIVERED", RA.TILE_NOT_DELIVERED, "delivery_status", "NOT_DELIVERED"),
  only("DELIVERED", RA.TILE_DELIVERED, "delivery_status", "DELIVERED"),
  only("LOSSES", RA.TILE_LOSSES, "transaction_type", "LOSS"),
  only("RECEIPTS", RA.TILE_RECEIPTS, "transaction_type", "RECEIVED"),
  only("RETURNS", RA.TILE_RETURNS, "transaction_type", "RETURNED"),
  only("QUIET_3_DAYS", RA.TILE_QUIET_3_DAYS, "not_synced_hours", 72),
  only("QUIET_WEEK", RA.TILE_QUIET_WEEK, "not_synced_hours", 168),
  order("WIDEST_GAP", RA.TILE_WIDEST_GAP, "gap", "desc"),
  order("NEWEST_TREATED", RA.TILE_NEWEST, "administration_date", "desc"),
  order("NEWEST_HOMES", RA.TILE_NEWEST, "registration_date", "desc"),
  order("NEWEST_STOCK", RA.TILE_NEWEST, "record_date", "desc"),
];

/** The tiles that work in this report. `week` are the last days of the campaign so far, if it has begun. */
export const tilesOf = (template, week) => {
  const [sheet] = template.sheets;
  const has = ({ column, filter }) => (column ? sheet.layout !== "pivot" && sheet.columns.includes(column) : template.filters.includes(filter));
  return [...TILES.filter(has), ...(week && template.filters.includes("date_range") ? [{ key: "WEEK", label: RA.OPT_WEEK, dates: week }] : [])];
};

const PATIENCE_MS = 3000;

/** The findings about this report, from the area everything sits under. None when they cannot be read. */
export const findingsFor = async (client, criteria, template) => {
  const { code } = runnable(template);
  if (!Object.values(FOUND).some((found) => found.template === code)) return [];
  const read = async () => {
    const focus = await focusArea(client, criteria);
    const { tenantId, contextId } = criteria;
    const { insights } = await client.insights({ tenantId, contextId, ...(focus && { boundaryCode: focus.code }), includeStale: true });
    return insights.filter((card) => FOUND[card.rule]?.template === code && worthShowing(card));
  };
  // The window does not wait long for what it can do without.
  return Promise.race([read().catch(() => []), new Promise((resolve) => setTimeout(resolve, PATIENCE_MS, []))]);
};

const TILES_SHOWN = 2;

/**
 * What the card shows this time, from what was shown before: a finding, a question it answers and two tiles.
 * `history` is of this report, `told` of the findings.
 */
export const openCard = ({ template, tiles, findings, history, told }) => {
  const [finding] = notLast(findings, told, ({ id }) => id);
  const pool = finding ? FOUND[finding.rule].hooks : HOOKS[template.code] || HOOKS[template.extends] || ANY_REPORT;
  const [hook] = nextShown(pool, history, 1, String);
  return { hook, finding, tiles: nextShown(tiles, history, TILES_SHOWN) };
};

/** A tile that is not on the card; one never seen before, if there is any. */
export const surprise = (tiles, shown, history, random = Math.random) => {
  const left = tiles.filter((tile) => !shown.includes(tile));
  const fresh = left.filter(({ key }) => !history.includes(key));
  const from = fresh.length ? fresh : left;
  return from[Math.floor(random() * from.length)];
};

/** The request with a tile's choice in it. A column it needs comes back when the user had left it out. */
export const withTile = (spec, template, columns, { column, filter, value, dates, rowFilter, sort }) => {
  const [{ key, columns: all }] = template.sheets;
  const asked = {
    ...spec,
    ...((filter || dates) && { filters: { ...spec.filters, ...(filter && { [filter]: { values: [value] } }), ...(dates && { date_range: dates }) } }),
    ...((rowFilter || sort) && { sheets: [{ key, ...(rowFilter && { rowFilter }), ...(sort && { sort }) }] }),
  };
  return withColumns(
    asked,
    template,
    all.filter((code) => columns.includes(code) || code === column),
  );
};

/** The filters of a request that a tile stands for, in the tile's words: [filter, text]. */
export const filtersIn = ({ filters = {} }, t) =>
  TILES.filter(({ filter, value }) => filter && filters[filter]?.values?.length === 1 && String(filters[filter].values[0]) === String(value)).map(
    ({ filter, label }) => [filter, t(label)],
  );

const percent = (value) => Math.min(100, Math.max(0, value));

const barsIn = ({ rule, values = {} }, nameOf, t) => {
  if (rule === "BOUNDARIES_BEHIND_TARGET" && values.areaCount) {
    const { behindCount, areaCount, expectedPct, worstBoundaryCode, worstGapPct } = values;
    const all = { label: t(RA.INSIGHTS_CAPTION_BEHIND), figure: `${behindCount}/${areaCount}`, share: percent((100 * behindCount) / areaCount) };
    if (!worstBoundaryCode || expectedPct === undefined) return [all];
    const gap = fill(t(RA.INSIGHTS_GAP), { points: worstGapPct });
    return [all, { label: nameOf(worstBoundaryCode), figure: gap, share: percent(expectedPct - worstGapPct), mark: percent(expectedPct) }];
  }
  if (rule === "FORECAST_TO_TARGET" && values.forecastPct !== undefined) {
    return [
      { label: t(RA.BAR_NOW), figure: `${values.coveragePct}%`, share: percent(values.coveragePct) },
      { label: t(RA.INSIGHTS_CAPTION_FORECAST), figure: `${values.forecastPct}%`, share: percent(values.forecastPct) },
    ];
  }
  if (rule === "STOCK_RISK" && values.balanceCount) {
    const { balanceCount: count, lowCount, negativeCount, minDays } = values;
    return [
      { label: fill(t(RA.BAR_LOW), { minDays }), figure: `${lowCount}/${count}`, share: percent((100 * lowCount) / count) },
      { label: t(RA.BAR_NEGATIVE), figure: `${negativeCount}/${count}`, share: percent((100 * negativeCount) / count) },
    ];
  }
  return [];
};

/** A finding as bars, where the service gave the figures. Every figure in words is its own; `mark` is the target. */
export const barsOf = (finding, nameOf, t) => barsIn(finding, nameOf, t).filter(({ share }) => Number.isFinite(share));

export const sentenceOf = (finding, nameOf, t) => headline(finding, nameOf, t).sentence || finding.text;
