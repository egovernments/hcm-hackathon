/** What a report will contain, in words. */
import { formatNumber } from "../../components/ReportAssistant/format";
import { RA } from "../../configs/reportAssistant/keys";
import { previewFacts } from "./chat";
import { fill } from "./insights";
import { labelOf } from "./reportSpec";

const ORDERS = { date: ["OLDEST", "NEWEST"], datetime: ["OLDEST", "NEWEST"], integer: ["LOWEST", "HIGHEST"], decimal: ["LOWEST", "HIGHEST"], percent: ["LOWEST", "HIGHEST"] };
const orderKey = (type, dir) => RA[`ORDER_${(ORDERS[type] || ["A_Z", "Z_A"])[dir === "desc" ? 1 : 0]}`];

/**
 * The lines above the choices, as [label, text]. `spec` is the request with the user's choices, `preview` the
 * service's answer with its columns, order and row filter; `missing` is from `missingChoices`; `rows` is left out
 * while it is not known.
 */
export const contentsOf = ({ preview, spec, template, areas, missing, question, rows }, t, language) => {
  const [sheet] = preview.spec?.sheets || [];
  const facts = previewFacts({ columns: preview.columns, spec: { ...spec, sheets: sheet && [sheet] } }, areas, t);
  const nameOf = (column) => labelOf(t, column.labelCode, column.label);
  const chosen = (label, text) => (missing.some((choice) => choice.label === label) ? t(RA.NOT_CHOSEN) : text);
  const { from, to } = spec.filters?.date_range || {};
  const cycles = spec.filters?.cycle?.values;
  const order = (sheet?.sort || []).flatMap(({ key, dir }) => {
    const column = facts.columns.find(({ code }) => code === key);
    return column ? [fill(t(orderKey(column.type, dir)), { column: nameOf(column) })] : [];
  });
  const { kept } = facts;
  const limit = kept && `${formatNumber(kept.value, language)}${kept.column.type === "percent" ? "%" : ""}`;

  return [
    [RA.YOU_ASKED, question],
    // An area without a name is left out: an identifier tells the reader nothing.
    template.filters.includes("boundary") && [RA.A_AREA, chosen(RA.A_AREA, facts.areas && (facts.areas.join(", ") || t(RA.ALL_AREAS)))],
    template.filters.includes("date_range") && [
      RA.A_PERIOD,
      chosen(RA.A_PERIOD, from || to ? [from, to].filter(Boolean).join(" → ") : t(RA.OPT_CAMPAIGN)),
    ],
    template.filters.includes("cycle") && [RA.CYCLE, chosen(RA.CYCLE, cycles?.length ? cycles.join(", ") : t(RA.ALL_CYCLES))],
    [RA.ONLY_ROWS, kept && fill(t(RA[`ROWS_${kept.op}`]), { column: nameOf(kept.column), value: limit })],
    [RA.ORDER, order.join(", ")],
    [RA.COLUMNS, facts.columns.map(nameOf).join(", ")],
    [RA.ABOUT_ROWS, rows === undefined ? "" : formatNumber(rows, language)],
  ].filter((line) => line && line[1]);
};
