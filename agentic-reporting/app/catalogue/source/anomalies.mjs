// The "Anomalies" part inside the daily report and the end-of-campaign review. The SOP anomaly report has the detail; this says how much there is and where to look first.
// Rules: "worth checking", a reason to ask and never a finding against a person. No distributor codes, no homes, no visit positions. Not for partners:
// every section here has a query on procedure-check keys, which the access policy hides from them, so none may be plain text.
// `requires`: the section appears once the pack has those keys. `until`: it is shown only while the pack does not have them yet.
// `over` is the date rule from ../ranges.mjs. A round is one distributor's work in one cycle, so a figure in rounds can't follow single days.
const is = (dimension, value, op = "eq") => ({ dimension, op, value });
// Said once, under the first section, for the whole block.
const ASK = "Worth checking is a reason to ask, never proof of a mistake. A camp, a big family, a weak signal or a phone with the wrong time can explain it.";
const HEAD = "Anomalies: worth checking";
const x = (title, show, query, over, o = {}) => ({ part: HEAD, title, show, query, over, ...o });

// The same four reasons, counted in rounds (a whole cycle) or in distributor days (any dates). One round or day can have more than one.
const WORDS = { too_fast: "too fast", one_spot: "too many at one spot", no_location: "without a location", outside_hours: "outside 07:00 to 17:00" };
const unit = (name, found, checked, share, pre) => {
  const reasons = Object.keys(WORDS).map((k) => `${pre}_${k}`), requires = [checked, share, ...reasons];
  return { requires, found, measures: requires, sentence: { unit: name, found, checked, reasonMeasures: Object.fromEntries(Object.entries(WORDS).map(([k, w]) => [`${pre}_${k}`, w])) },
    columnLabels: { [found]: "Worth checking", [checked]: "Checked", [share]: "Share", [`${pre}_too_fast`]: "Too fast", [`${pre}_one_spot`]: "One spot", [`${pre}_no_location`]: "No location", [`${pre}_outside_hours`]: "Outside hours" } };
};
const ROUNDS = unit("rounds", "distributors_to_check", "distributor_rounds", "rounds_to_check_share", "rounds"), DAYS = unit("distributor days", "distributor_days_to_check", "distributor_days_checked", "days_to_check_share", "days");
// The screen shows the sentence in place of the numbers: anomalySentence() in ../anomalies.mjs.
const line = (u, over, note) => x(HEAD, "kpi", { kind: "value", measure: u.found, measures: u.measures }, over, { requires: u.requires, sentence: u.sentence, note: `${note} ${ASK}` });
// dropZeros: leave out places with nothing to check. The query can't, and they sort last.
const first = (u, over, report, note) => x("Where to look first", "table", { kind: "breakdown", dimension: "facility", measure: u.found, measures: u.measures, sort: "desc", limit: 5 }, over,
  { requires: u.requires, columnLabels: u.columnLabels, note, dropZeros: true, mayBeEmpty: true, emptyText: "Nothing is worth checking here.", opens: { report, filter: "facility", range: true } });
const split = (title, dimension, u, over, note) => x(title, "table", { kind: "breakdown", dimension, measure: u.found, measures: u.measures, sortBy: "group", sort: "asc", limit: 40 }, over, { requires: u.requires, columnLabels: u.columnLabels, note });
const map = (color, over, note, o = {}, more = {}) => x("By facility", "map", { kind: "points", entity: "facility_cycles", color, label: "facility", ...o }, over, { requires: [color], note: `One pin for each health facility, coloured by its share of rounds worth checking ${note}. A facility has about eight rounds in a cycle, so one round can change its colour.`, ...more });
const SHARE = "Read the share beside the number: 2 of 6 is not 2 of 60. A facility with 0 has nothing worth checking. Too fast means more than 3 records in a minute, or exactly 3 twice or more in a round.";
// A replayed daily report must say which days each part covers.
const replayed = (sections) => sections.map((s) => ({ replay: { cycle: "cycle", dates: "day" }[s.over], ...s }));

/** Also in the SOP report that the review opens, so the same table stands in both. */
export const byCycle = () => split("By cycle and reason", "cycle", ROUNDS, "none", "In rounds. One can have more than one reason.");

export default {
  "daily-progress": replayed([
    line(DAYS, "dates", "A distributor day is one distributor on one day."),
    first(DAYS, "dates", "sop-anomalies", `Up to five facilities, in distributor days. ${SHARE}`),
    { ...split("By day and reason", "campaign_day", DAYS, "dates", "In distributor days. One can have more than one reason."), replay: "to date" },
    map("check_share_band", "cycle", "in the cycle"),
  ]),
  "campaign-review": [
    line(ROUNDS, "none", "Over the whole campaign. A round is one distributor's work in one cycle."),
    first(ROUNDS, "none", "sop-anomalies-review", `Up to five facilities, in rounds. ${SHARE}`),
    byCycle(),
    // The campaign's band is on each of a facility's cycles, so one cycle gives one pin.
    map("check_share_band_campaign", "none", "over the whole campaign", { filters: [is("cycle", "Cycle 3")] }, { campaignTypes: ["SMC"] }),
    map("check_share_band_campaign", "none", "over the whole campaign", { filters: [is("cycle", "Single round")] }, { campaignTypes: ["ITN"] }),
  ],
  questions: [{ ask: "Is anything in this campaign worth checking?", report: "campaign-review" }, { ask: "Where should supervisors look first?", report: "daily-progress" }],
  measures: [
    ["distributor_days_checked", "Distributor days checked", "One for each distributor and day with records", "distributors, once per day with records", "procedure_days", "none"],
    ["days_to_check_share", "Share of distributor days worth checking", "How much of the days' work is worth asking about", "distributor days worth checking ÷ distributor days checked", "procedure_days", "down"],
    ["days_too_fast", "Days worth checking: too fast", "Days with very quick records", "distributor days with more than 3 records in a minute, or exactly 3 when it happened twice or more in the round", "procedure_days", "down"],
    ["days_one_spot", "Days worth checking: too many at one spot", "Days with records of many homes at one place", "distributor days marked for records close together", "procedure_days", "down"],
    ["days_no_location", "Days worth checking: no location", "Days with many records without a position", "distributor days with 20% of records or more without a location", "procedure_days", "down"],
    ["days_outside_hours", "Days worth checking: outside 07:00 to 17:00", "Days with many early or late records", "distributor days with 20% of records or more outside 07:00 to 17:00", "procedure_days", "down"],
    ["rounds_too_fast", "Rounds worth checking: too fast", "Rounds with very quick records", "rounds with more than 3 records in a minute, or exactly 3 twice or more", "procedure_workers", "down"],
    ["rounds_one_spot", "Rounds worth checking: too many at one spot", "Rounds with records of many homes at one place", "rounds marked for records close together", "procedure_workers", "down"],
    ["rounds_no_location", "Rounds worth checking: no location", "Rounds with many records without a position", "rounds with 20% of records or more without a location", "procedure_workers", "down"],
    ["rounds_outside_hours", "Rounds worth checking: outside 07:00 to 17:00", "Rounds with many early or late records", "rounds with 20% of records or more outside 07:00 to 17:00", "procedure_workers", "down"],
    ["rounds_to_check_share", "Share of rounds worth checking", "How much of the work is worth asking about", "rounds worth checking ÷ rounds checked. A round is one distributor in one cycle", "procedure_workers", "down"],
  ].map(([key, label, plain, formula, entity, goodDirection]) => ({ key, label, plain, formula, entity, goodDirection, campaignTypes: ["SMC", "ITN"], note: "Worth checking, never proof." })),
  dimensions: [["check_share_band", "Share of rounds worth checking, one cycle", "A facility's band: None, Under 20%, 20% to under 50%, 50% or more", { internal: true }], ["check_share_band_campaign", "Share of rounds worth checking, whole campaign", "The same, over all cycles", { internal: true }],
    ["check_share", "Share of rounds worth checking, as a number", "For one cycle", { internal: true, type: "number" }], ["check_share_campaign", "Share over the whole campaign, as a number", "Over all cycles", { internal: true, type: "number" }]],
};
