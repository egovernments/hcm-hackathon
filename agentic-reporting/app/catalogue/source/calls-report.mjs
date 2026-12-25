// The ready-made report "What people called in". The figures, their names and splits are defined in calls.mjs, never here.
// Merged by build.mjs, and only once the pack has every key: until then nobody sees a report that can't be answered.
// No caller, not even their role (closed to everybody by the access rules), no name and no words of a call: only how many, where, what about, confirmed or not, and what became of it. Not for partners.
// No calls is not a finding: the line may be unused, or the engine just started again. So no part shows 0 there; each says it in a sentence.
import calls from "./calls.mjs";

export const NONE = "No calls have arrived for this area and these dates. That can also mean that nobody used the call line, so it says nothing about how the campaign went.";
export const SURE = ["calls_confirmed", "calls_not_confirmed", "calls_confirmation_unknown"]; // the three together are all calls, so they never stand apart

const named = (key) => calls.measures.find((m) => m.key === key).label;
const x = (title, show, query, note) => ({ title, show, query, mayBeEmpty: true, emptyText: NONE, ...(note ? { note } : {}) });
const one = (measure) => x(named(measure), "kpi", { kind: "value", measure });
const by = (dimension, measures) => ({ kind: "breakdown", dimension, measure: "calls", ...(measures ? { measures } : {}), limit: 100, sort: "desc" });

const all = {
  questions: [{ ask: "What did people call in?", report: "calls-by-phone" }],
  reports: [{
    key: "calls-by-phone", title: "What people called in", for: ["national", "state", "district", "supervisor"], when: "after", origin: "new", campaignTypes: calls.measures[0].campaignTypes,
    answers: "What did staff report by phone, from where, and what became of it?", decision: "Which calls still need someone to act", needs: ["calls"],
    sections: [
      { title: "Before you read this", show: "text", text: "Each call is what one person told us, not something we have checked. Confirmed means that the caller said yes when the report was read back. Two people can call about the same thing." },
      one("calls"),
      ...SURE.map(one),
      x("What the calls were about", "bar", by("call_kind")),
      x("What happened next", "bar", by("call_outcome"), "Told means passed on, but not answered yet. Asked for means that something was asked for because of the call, such as medicine."),
      x("Calls by day", "line", { kind: "series", measure: "calls", grain: "day" }),
      x("Calls by district", "table", by("lga", [...SURE, "calls_open"])),
      x("Calls by ward", "table", by("ward", [...SURE, "calls_open"]), "Some calls name no ward. They stand together in one line without a ward's name. Field supervisors don't see them."),
    ],
  }],
};

/** What of this goes into the catalogue: all of it when the pack can answer it, else nothing. `missing` says what it waits for. */
export default function callsReport(pack) {
  const lacks = (kind, keys) => keys.filter((k) => !pack[kind].has(k));
  const missing = [...lacks("entities", calls.entities.map((e) => e.key)), ...lacks("measures", calls.measures.map((m) => m.key)), ...lacks("dimensions", calls.dimensions.map(([k]) => k))];
  return missing.length ? { questions: [], reports: [], missing } : { ...all, missing };
}
