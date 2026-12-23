// MADE-UP insights for the mock, written by hand to match the flags in seed.js at 11:00.
// They answer like the engine: the same fields, access by area and level, and error codes.

const text = (type, confidence, area_path, flag_ids, title, summary, likely_cause, suggested_action, coaching, about_user = null) =>
  ({ type, confidence, area_path, flag_ids, title, summary, likely_cause, suggested_action, coaching, about_user, min_level: about_user ? 2 : 1 });

const EXAMPLES = [
  text("COMPLEX_CASE", "MEDIUM", "d1/b1/a1/", [1003, 1008], "Two flags may be one event",
    "One worker has two different flags from the same morning: many records in a short time, and one beneficiary recorded twice. They may have one cause.",
    "The records may have been entered together, and one was saved twice.",
    "Make one call about both flags before the afternoon round.",
    "Thank you for getting through a busy morning. Is the app slow to confirm when you save?"),
  text("EARLY_WARNING", "LOW", "d1/b2/a4/", [1009, 1011], "Two kinds of flags in one ward this morning",
    "Two workers in this ward have flags: one for many records in a short time, one for records that waited long to sync.",
    "The network in this ward may be weak, so records are entered or sent together later.",
    "Ask the team in this ward today how the network is, and agree when to sync.",
    "If the network is weak, tell us early. We can plan a sync stop together."),
  text("FALSE_ALARM_PATTERN", "LOW", "d1/b1/", [1005, 1006, 1003, 1012], "The same kind of flag is often dismissed",
    "Two of these flags were dismissed today, one for late entry and one for a busy street. Two more of the same kind are open.",
    "The limit may be too strict for busy streets.",
    "Check the two open flags for the same reasons, and tell the rules owner what you find.",
    "Thank you for noting the reasons. They help to improve the checks."),
  text("SUPPORT_NEEDED", "LOW", "d1/b1/", [1003, 1004, 1012], "A supervisor may need help with new flags",
    "Three high flags in this block are waiting for a review.",
    "The supervisor may be on a visit or have a weak network.",
    "Call the supervisor and offer to look at one of the flags together.",
    "What would help you most right now?", "sup-aisha"),
];
const REASONS = ["NOT_USEFUL", "WRONG_CAUSE", "ALREADY_KNOWN", "NOT_A_PROBLEM", "OTHER"];
const RUN_MS = 2500;

export function createInsights(fail) {
  const items = EXAMPLES.map((e, n) => ({
    id: n + 1, priority: n + 1, source: "CLAUDE", status: "OPEN", reason_code: null, note: null, decided_by: null, decided_at: null, ...e,
  }));
  let runningUntil = 0;
  const visible = (user, i) => user.areas.some((a) => i.area_path.startsWith(a)) && user.level >= i.min_level && i.about_user !== user.user_id;
  const out = ({ min_level, ...i }) => i;
  return {
    list: (user, status, now) => ({
      as_of: now, ai_on: true, may_run: user.level >= 2, running: Date.now() < runningUntil,
      last_run: { id: 1, status: "DONE", source: "CLAUDE", problem: null, started_at: now, finished_at: now },
      items: items.filter((i) => i.status === status && visible(user, i)).map(out),
    }),
    run: (user) => {
      if (user.level < 2) fail(403, "NOT_ALLOWED", "Only district supervisors and campaign managers can start this.");
      runningUntil = Date.now() + RUN_MS;
      return { started: 1 };
    },
    decide: (user, id, body, now) => {
      const i = items.find((x) => x.id === Number(id) && visible(user, x)) || fail(404, "NOT_FOUND", "Insight not found.");
      if (!["ACCEPT", "REJECT"].includes(body?.decision)) fail(422, "INVALID", "Check the marked fields.", { fields: ["decision"] });
      if (body.decision === "REJECT" && !REASONS.includes(body.reason_code)) {
        fail(422, "MISSING_FIELD", "Fill in the missing fields first.", { fields: ["reason_code"] });
      }
      if (i.status !== "OPEN") fail(409, "CHANGED", "This insight was already decided or replaced. Reload the list.");
      Object.assign(i, { status: `${body.decision}ED`, reason_code: body.reason_code ?? null, note: body.note ?? null, decided_by: user.user_id, decided_at: now });
      return out(i);
    },
  };
}
