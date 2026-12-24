/** Turns what the user picks in the chat into the service's replies and requests. */

/** A form's answer. Dates go as one range; recipients are always the person chatting. */
export const formReply = (action, values, userId) => ({
  actionId: action.id,
  values: action.fields.reduce((found, { kind, key, default: initial }) => {
    if (kind === "date_range") {
      const { from, to } = values[key] || {};
      return from && to ? { ...found, [key]: { from, to } } : found;
    }
    if (kind === "recipients") return { ...found, [key]: [userId] };
    const value = values[key] || initial;
    return value ? { ...found, [key]: value } : found;
  }, {}),
});

/** What the user filled in, in words. A new session knows only these words, not the form. */
export const formText = (action, values, nameOf) =>
  action.fields
    .flatMap(({ kind, key, labelCode, options, default: initial }) => {
      if (kind === "recipients") return [];
      const value = values[key] || initial;
      if (!value) return [];
      const said = kind === "date_range" ? `${value.from} → ${value.to}` : options?.find(({ code }) => code === value)?.text || value;
      return [`${nameOf(labelCode)}: ${said}`];
    })
    .join(", ");

/**
 * The message to repeat in a new session: the old one's choices are unknown there, so their words
 * are sent, with the last report to carry on from.
 */
export const resumeMessage = (message, shown, lines) => {
  const spec = message.spec || lastPreview(lines)?.preview.spec;
  return { text: message.text || shown, ...(spec && { spec }) };
};

/** A form can be sent once every field it requires, and the user can fill, has a value. */
export const isComplete = (action, values) =>
  action.fields.every(({ kind, key, required, default: initial }) => {
    if (!required || kind === "recipients") return true;
    if (kind === "date_range") {
      const { from, to } = values[key] || {};
      return Boolean(from && to && from <= to);
    }
    return Boolean(values[key] || initial);
  });

/** The newest reply with a report to show. A preview opens the report window when it names its template. */
export const lastPreview = (lines) => [...lines].reverse().find(({ preview }) => preview?.spec?.templateCode);

/** What the user last asked in words before a reply. Answers to the chat's own questions do not count. */
export const questionBefore = (lines, reply) =>
  lines
    .slice(
      0,
      lines.findIndex(({ id }) => id === reply.id),
    )
    .reverse()
    .find(({ asked }) => asked)?.asked;

const MAX_BUTTONS = 3;

/** Whether there are too many options to show each as a button. */
export const asDropdown = (options) => options.length > MAX_BUTTONS;

/** The file type the user has settled on; none while a button of the reply still asks for it. */
export const chosenFormat = ({ actions, preview }) =>
  (actions || []).some(({ formats }) => formats?.length) ? undefined : preview?.spec?.format?.toLowerCase();

/** The report a chat button stands for. The service holds its details under the button's `ref`. */
export const specOfButton = (action, message, { tenantId, contextId }, locale, format) => ({
  tenantId,
  contextId,
  specRef: action.ref,
  format: format || message.preview?.spec?.format || "XLSX",
  locale,
});

/** Carries out a button of the chat. None creates a report: `onAsk` asks for its choices first. */
export const runButton = (action, spec, { onAsk, onSave, onOpenReport }) => {
  if (action.action === "GENERATE_REPORT") return onAsk(spec);
  if (action.action === "SAVE_TEMPLATE") return onSave(spec);
  return onOpenReport(action.ref);
};

/** Buttons this screen can carry out. Scheduling and sharing are not offered from the chat yet. */
export const SUPPORTED_BUTTONS = ["GENERATE_REPORT", "SAVE_TEMPLATE", "OPEN_REPORT"];

const SIGNS = { LT: "<", LE: "≤", GT: ">", GE: "≥" };

const PASSES = { LT: (a, b) => a < b, LE: (a, b) => a <= b, GT: (a, b) => a > b, GE: (a, b) => a >= b };

/** The made-up rows that agree with the sheet's row filter: a sample of 90 under "below 80" would mislead. */
export const keptRows = (preview, rows) => {
  const filter = preview.spec?.sheets?.[0]?.rowFilter;
  return filter ? rows.filter((row) => PASSES[filter.op](Number(row[filter.column]), filter.value)) : rows;
};

/** What a chat preview says about the report: its columns, once each, and the area and dates it covers. */
export const previewFacts = (preview, areas, t) => {
  const columns = preview.columns.filter((column, index, all) => all.findIndex(({ code }) => code === column.code) === index);
  const names = (preview.spec?.boundaryCodes || []).map((code) => {
    const known = areas.find((area) => area.code === code)?.label;
    if (known) return known;
    const found = [code, `ADMIN_${code}`].find((key) => t(key) !== key);
    return found ? t(found) : "";
  });
  const { from, to } = preview.spec?.filters?.date_range || {};
  const filter = preview.spec?.sheets?.[0]?.rowFilter;
  const filtered = filter && columns.find(({ code }) => code === filter.column);
  return {
    columns,
    kept: filtered ? { column: filtered, op: filter.op, sign: SIGNS[filter.op], value: filter.value } : null,
    // Null when an area has no name: an identifier tells the reader nothing.
    areas: names.every(Boolean) ? names : null,
    dates: from && to ? `${from} → ${to}` : "",
  };
};

export const sendOnceMore = (send) => send().catch((failure) => (failure.code === "UNREACHABLE" ? send() : Promise.reject(failure)));
