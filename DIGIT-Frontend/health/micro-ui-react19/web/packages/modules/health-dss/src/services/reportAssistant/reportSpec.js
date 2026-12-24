/** What a report request is made of, and how the screen words the service's codes. */
import { RA, TEMPLATE_DESCRIPTIONS } from "../../configs/reportAssistant/keys";

export const ACTIVE_STATUSES = ["QUEUED", "RUNNING"];

/**
 * The request for preview and create. Only what the user chose is sent; the service fills in
 * the rest. Columns are sent only when changed, and then for every sheet, in the template's order.
 */
/** A saved template is run as the report it was made from; the service's own variants run under their own code. */
export const runnable = (template) => (template.visibility === "SYSTEM" ? template : { ...template, code: template.extends || template.code });

export const buildSpec = ({ tenantId, contextId, template, format, locale, areaCode, cycle, from, to, hidden = {} }) => {
  const filters = {
    ...(cycle && { cycle: { values: [Number(cycle)] } }),
    ...((from || to) && { date_range: { ...(from && { from }), ...(to && { to }) } }),
  };
  const changed = Object.values(hidden).some((columns) => columns.length);
  return {
    tenantId,
    contextId,
    templateCode: template.code,
    format,
    locale,
    ...(areaCode && { boundaryCodes: [areaCode] }),
    ...(Object.keys(filters).length && { filters }),
    ...(changed && {
      sheets: template.sheets.map(({ key, columns }) => ({ key, columns: columns.filter((code) => !(hidden[key] || []).includes(code)) })),
    }),
  };
};

/** A suggestion for a large report: objects merge, arrays replace. */
export const applyPatch = (spec, patch) => {
  const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);
  return Object.entries(patch).reduce(
    (next, [key, value]) => ({ ...next, [key]: isObject(value) && isObject(next[key]) ? applyPatch(next[key], value) : value }),
    { ...spec },
  );
};

/**
 * The request with these columns in the template's first sheet. What else a sheet asks for, such as
 * its order or which rows it keeps, stays as it was, unless it needs a column that is left out:
 * the service rejects that.
 */
export const withColumns = (spec, template, columns) => ({
  ...spec,
  sheets: template.sheets.map((sheet, index) => {
    const asked = spec.sheets?.find(({ key }) => key === sheet.key);
    const kept = index === 0 ? columns : asked?.columns || sheet.columns;
    const { sort, splitBy, rowFilter, ...rest } = asked || {};
    const sorted = sort?.filter(({ key }) => kept.includes(key));
    return {
      ...rest,
      key: sheet.key,
      columns: kept,
      ...(sorted?.length && { sort: sorted }),
      ...(kept.includes(splitBy) && { splitBy }),
      ...(kept.includes(rowFilter?.column) && { rowFilter }),
    };
  }),
});

/** The request with what was settled elsewhere: other filters, areas, and the rows and order of the first sheet. */
export const withKept = (spec, template, { codes, filters = {}, sheet = {} }, several) => {
  const { cycle, ...others } = filters;
  const all = { ...others, ...(several && cycle && { cycle }), ...spec.filters };
  const [{ key, columns }] = template.sheets;
  const sheets = spec.sheets || [{ key, columns }];
  return {
    ...spec,
    ...(codes && { boundaryCodes: codes }),
    ...(Object.keys(all).length && { filters: all }),
    ...(Object.keys(sheet).length && { sheets: sheets.map((item) => (item.key === key ? { ...sheet, ...item } : item)) }),
  };
};

/**
 * A report's request with another area, cycle, dates or file type; its sheets and other filters stay.
 * An area or cycle left undefined stays as it was; null is every area, an empty cycle is all of them.
 * No dates means the whole campaign.
 */
export const rerunSpec = (spec, { format, areaCode, cycle, from, to }) => {
  const { boundaryCodes, filters, ...rest } = spec;
  const { date_range: _, cycle: cycles, ...others } = filters || {};
  const codes = areaCode === undefined ? boundaryCodes : areaCode && [areaCode];
  const kept = {
    ...others,
    ...(cycle === undefined ? cycles && { cycle: cycles } : cycle && { cycle: { values: [Number(cycle)] } }),
    ...((from || to) && { date_range: { ...(from && { from }), ...(to && { to }) } }),
  };
  return { ...rest, format, ...(codes?.length && { boundaryCodes: codes }), ...(Object.keys(kept).length && { filters: kept }) };
};

/**
 * What to change in a report the service rejects as invalid, from the field it names. Its own
 * description is in English and written for developers, so it is not shown.
 */
export const invalidSpecText = ({ field = "" } = {}) =>
  /(^|\.)(filters\.cycle|sheets\[\d+\]\.columns)$/.test(field) ? RA.ERR_NEEDS_CYCLE : RA.ERR_CHOICES;

/** The most rows the service puts in one file of this type; undefined when it names no limit. */
export const rowLimitOf = (context, format) => context.limits?.rowLimits?.find((item) => item.format === format)?.rows;

/** "HCM_REPORT_COLUMN_COVERAGE_PCT" reads "Coverage pct" while HCM has no message for it. */
export const readable = (code = "") => {
  const words = code
    .replace(/^HCM_REPORT_(COLUMN_|SHEET_|TAG_|SUGGESTION_)?/, "")
    .replace(/_(TITLE|DESCRIPTION|LOGIC)$/, "")
    .replace(/_/g, " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const labelOf = (t, code, fallback) => {
  const text = t(code);
  return text === code ? fallback || readable(code) : text;
};

export const templateName = (t, template) => template.name || labelOf(t, template.titleCode || template.code);

/** The group that shows a template. One of an unknown visibility stays in sight among the default templates. */
export const templateGroup = ({ visibility }) => (["USER", "TEAM"].includes(visibility) ? visibility : "SYSTEM");

/** What a report holds. HCM's message wins; until it has one, our own line says it. */
export const templateDescription = (t, template) => {
  const code = template.extends || template.code;
  if (template.descriptionCode && t(template.descriptionCode) !== template.descriptionCode) return t(template.descriptionCode);
  return TEMPLATE_DESCRIPTIONS[code] ? t(TEMPLATE_DESCRIPTIONS[code]) : labelOf(t, template.descriptionCode || code, templateName(t, template));
};
