// What the flag page compares: the measured value with the rule's limit and with other workers, and a
// worker's stock in with stock out. It uses only the numbers the engine sends with the flag, and leaves
// out a comparison when one of its sides is missing.

import { RULE_INFO } from "./constants.js";
import { formatNumber, plural } from "./format.js";

const isNumber = (v) => typeof v === "number" && Number.isFinite(v);
const tidy = (n) => Math.round(n * 10) / 10; // 28.6 - 3 is 25.6, not 25.600000000000001
const units = (n) => plural(n, "unit").replace(String(n), formatNumber(n));

/** "% more given out than received" to "More given out than received": what was measured, as a row's name. */
function measureName(unit) {
  const words = (unit || "").replace(/^%\s*(of\s+)?/, "");
  return words ? words[0].toUpperCase() + words.slice(1) : "Measured value";
}

/** Stock in against stock out: the summary, its rows and the evidence they use. Null when the flag has no stock numbers. */
function stock(e) {
  if (!isNumber(e.received_accepted) || !isNumber(e.given_out)) return null;
  const received = e.received_accepted;
  const returned = e.returned || 0;
  const out = e.given_out + returned;
  const more = out > received;
  const gap = Math.abs(out - received);
  const total = Math.max(out, received);
  if (!total) return null;
  // What could still explain the gap: stock on its way in, or a return on its way back.
  const pendingKey = more ? "in_transit" : "return_unconfirmed";
  const pending = e[pendingKey] || 0;
  const maybe = Math.min(pending, gap);
  const covers = pending >= gap;
  const rows = [{
    key: "units", label: "Units given out or returned", mine: formatNumber(out), note: returned > 0 ? `${formatNumber(e.given_out)} given out, ${formatNumber(returned)} returned` : null,
    other: `${formatNumber(received)} received`, tone: gap ? "bad" : "ok", result: gap ? `${formatNumber(gap)} ${more ? "more" : "missing"}` : "Equal",
  }];
  if (gap && isNumber(e[pendingKey])) {
    rows.push({
      key: pendingKey, label: more ? "Sent, not yet accepted" : "Returned, not yet confirmed", mine: pending ? formatNumber(pending) : "None", other: `${formatNumber(gap)} needed`,
      tone: covers ? "ok" : pending ? "warn" : "bad", result: covers ? "Explains it" : pending ? "Explains part" : "Does not explain it",
    });
  }
  const keys = ["received_accepted", "given_out", "returned", ...rows.slice(1).map((r) => r.key)];
  if (more && gap && isNumber(e.in_transit)) keys.push("in_transit_covers_gap");
  if (e.gap_units === gap) keys.push("gap_units");
  return {
    keys, rows,
    summary: gap > 0 && {
      strong: `${formatNumber(gap)} of ${units(total)}`,
      rest: more ? "went out without received stock to cover them" : "received are not accounted for",
      parts: [
        { tone: "ok", value: more ? received : out, label: more ? "Covered by received stock" : "Given out or returned" },
        { tone: "warn", value: maybe, label: more ? "Sent, not yet accepted" : "Returned, not yet confirmed" },
        { tone: "bad", value: gap - maybe, label: more ? "Not covered" : "Not accounted for" },
      ],
    },
  };
}

/**
 * { summary: { strong, rest, parts: [{ tone, value, label }] } | null, groups: [{ title, rows, foot }], keys }.
 * A row is { key, label, mine, note, other, tone: ok | warn | bad, result }. `keys` are the evidence the
 * comparison shows, which the details then leave out.
 */
export function compareFlag(flag) {
  const e = flag.evidence || {};
  const unit = flag.unit || RULE_INFO[flag.ruleId]?.unit || "";
  const show = (n) => `${formatNumber(n)}${unit.startsWith("%") ? "%" : ""}`;
  const { measured, threshold } = flag;
  const keys = new Set();
  const rows = [];
  let foot = null;
  if (isNumber(measured)) {
    if (isNumber(threshold)) {
      rows.push({ key: "limit", label: measureName(unit), mine: show(measured), other: `Limit ${show(threshold)}`, tone: "bad", result: measured > threshold ? "Over the limit" : "At the limit" });
    }
    if (isNumber(e.others_usual)) {
      const above = measured > e.others_usual;
      rows.push({ key: "others_usual", label: "Other workers nearby", mine: show(measured), other: `${show(e.others_usual)} is usual`, tone: above ? "warn" : "ok", result: above ? "Above usual" : "Usual" });
      keys.add("others_usual").add("others_compared");
      if (e.others_compared > 0) foot = `Usual is the middle value of ${plural(e.others_compared, "other worker")} around this area that day.`;
    }
    const typical = ["block_flagged_median_pct", "block_flagged_median_days"].find((k) => isNumber(e[k]));
    if (typical) {
      const above = measured > e[typical];
      rows.push({ key: typical, label: "Other flagged workers in the block", mine: show(measured), other: `${show(e[typical])} is typical`, tone: above ? "warn" : "ok", result: above ? "Above typical" : "Typical" });
      keys.add(typical);
    }
  }
  const s = stock(e);
  s?.keys.forEach((k) => keys.add(k));
  const over = isNumber(measured) && isNumber(threshold) && threshold >= 0 ? tidy(measured - threshold) : 0;
  const summary = s?.summary || (over > 0 ? {
    strong: `${show(over)} over the limit`, rest: `· ${show(measured)} measured, ${show(threshold)} allowed`,
    parts: [{ tone: "ok", value: threshold, label: "Allowed", text: show(threshold) }, { tone: "bad", value: over, label: "Over the limit", text: show(over) }],
  } : null);
  return {
    summary, keys,
    groups: [{ title: "Against the rule", rows, foot }, { title: "Stock", rows: s?.rows || [] }].filter((g) => g.rows.length),
  };
}
