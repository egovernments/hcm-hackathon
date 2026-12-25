// What people called in: calls to the campaign's own line, from the engine's event log (table fact_call_report). Shown once the pack has the keys.
// Counts only: never who called, never what they said. The caller's role isn't offered: with a ward it can be one person. Not for partners.
// SMC only: every call so far is about SMC 2026. The build asks for a number per type, so add ITN once there are calls about bed nets.
const WHY = "Not for partners.", SUM = "Confirmed, not confirmed and not recorded add up to all calls.", ONE = "Each call has one outcome: how far it has come. The four add up to all calls.";
const m = (key, label, plain, formula, goodDirection, note) => ({ key, label, plain, formula, entity: "call_reports", goodDirection, campaignTypes: ["SMC"], note: `${note} ${WHY}`.trim(), internal: true });
const d = (key, label, plain) => [key, label, plain, { internal: true }];
export default {
  entities: [{ key: "call_reports", label: "What people called in", plain: "Calls in which staff reported something, such as medicine running out", grain: "one row per call", group: "Supervision", icon: "message-square", fields: [], source: { postgres: "none: from the engine's event log", clickhouse: null, elasticsearch: null } }],
  measures: [
    m("calls", "Calls", "Calls in which somebody reported something, confirmed or not", "count of calls", "none", "Empty, not 0, when no calls have arrived."),
    m("calls_confirmed", "Calls confirmed", "The caller said yes when it was read back", "calls with a yes", "up", SUM),
    m("calls_not_confirmed", "Calls not confirmed", "The caller did not say yes when it was read back", "calls with a no", "down", SUM),
    m("calls_confirmation_unknown", "Calls, confirmation not recorded", "We can't say whether the caller confirmed it", "calls without a yes or no", "down", SUM),
    m("calls_open", "Calls, nothing done yet", "Nobody has been told and nothing has been asked for", "calls with no next step", "down", ONE),
    m("calls_told", "Calls told, not answered yet", "Passed on to a colleague or the person in charge, who may not have answered", "calls passed on", "none", ONE),
    m("calls_asked", "Calls, help asked for", "Something was asked for because of the call, such as medicine", "calls with a request", "none", ONE),
    m("calls_answered", "Calls answered", "The person in charge has answered", "calls with an answer", "up", ONE),
  ],
  dimensions: [
    d("call_kind", "What the call was about", "Medicine running out, people refusing, side effect or illness, phone or data problem, something else, or not sorted yet"),
    d("call_confirmed", "Confirmed by the caller", "Whether the caller said yes when it was read back: yes, no or not recorded"),
    d("call_outcome", "What happened next", "Nothing yet, told, asked for or answered"),
  ],
};
