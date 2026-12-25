// The mock's scene with a call. Four reports by phone, collected, and the call page of the district rings. More by /dev/call?what=picked_up, answered&answer=yes, missed&reason=time …
export function callScene({ put, doing, B, PLACES, DISTRICT }) {
  let ring = null;
  function rung() {
    const by = { source: "capture", trust: "untrusted", actor: { kind: "person" } }, all = [["shortage", true, 0], ["shortage", false, 2], ["refusal", true, 1], ["other", true, 3]].map(([kind, confirmed, p]) => put("report.received", { channel: "call", kind, confirmed, text: "These are the caller's own words" }, { ...by, place: PLACES[p] }));
    put("call.sorted", { report: all[3].id, kind: "data", before: "other" }, { place: PLACES[3], source: "core", cause: all[3].id });
    const at = { place: B, source: "gate" }, text = "This is the campaign desk with a report for Belepim. Four supervisors have called since nine o'clock. In Belozu, medicine is running out. There is more on your page. Nothing needs your yes. Please say: understood.";
    const together = put("call.collected", { to: DISTRICT, reports: all.map((e) => e.id), text }, { ...at, cause: all[0].id }), d = doing("call.staff", "Call a colleague", DISTRICT, text, "call");
    put("action.started", d, { ...at, cause: together.id }); ring = put("call.ringing", { action_id: d.action_id, to: DISTRICT, text }, { place: B, source: "core", cause: together.id }); put("action.done", d, { ...at, cause: ring.id });
  }
  const became = (what, data) => ring && put("call." + what, { call: ring.id, action_id: ring.data.action_id, to: DISTRICT, ...data }, { place: B, source: "core", cause: ring.id });
  return { rung, became, get chain() { return ring?.chain; } };
}
