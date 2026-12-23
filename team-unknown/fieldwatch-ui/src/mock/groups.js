// Groups of flags in the full mock: the engine's case calls (its CaseStore and
// CaseService on the branch unknown-grouped-ui), with the same limits. A group
// only holds flags together. Status, evidence and history stay with each flag.

import { workerName } from "./seed.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FINAL = new Set(["CLOSED", "DISMISSED"]);
const CONFIRMED = new Set(["VALIDATED", "ACTION", "CLOSED"]);
const LANES = ["DO_NOW", "QUICK_CHECK", "CAN_WAIT"];
const STATUSES = ["NEW", "IN_REVIEW", "VALIDATED", "ACTION"];
const SEVERITIES = ["high", "medium", "low"];

// fieldwatch.cases.* in the engine's settings.
const ALONE_TIMES = 3; // this many times above its limit, a flag is never grouped
const AREA_WORKERS = 5;
const WORKER_FLAGS = 2;
const REVIEW = DAY;
const CLOSE = 2 * DAY;
const DUE_SOON = HOUR;
const SAMPLE_FROM = 20;
const SAMPLE = 5;
const FAR = 2;
const ENOUGH = 5; // decisions, before the past says anything
const OFTEN = 0.6;

const isOpen = (f) => !FINAL.has(f.status);
const times = (f) => (f.threshold > 0 ? f.measured / f.threshold : 0);
const unique = (values) => [...new Set(values)];
const first = (order, values) => order.find((x) => values.includes(x));
const earliest = (values) => values.filter(Boolean).reduce((a, b) => (a == null || b < a ? b : a), null);

function groupBy(items, key) {
  const groups = new Map();
  for (const item of items) {
    const k = key(item);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(item);
  }
  return groups;
}

// ------------------------------------------------------------- forming

/** Puts new flags that belong together into groups. Area groups first, because one shared cause explains the most flags. */
export function formGroups(db, now) {
  const mayJoin = (f) => f.released && !f.group && f.status === "NEW" && f.workerRef && times(f) < ALONE_TIMES;
  const form = (kind, keyOf, isEnough, about) => {
    for (const [key, flags] of groupBy([...db.flags.values()].filter(mayJoin), keyOf)) {
      let group = [...db.groups.values()].find((g) => g.kind === kind && g.key === key && !g.started);
      if (!group) {
        if (!isEnough(flags)) continue;
        group = { id: db.groups.size + 1, kind, key, started: false, reviewDue: now + REVIEW, closeDue: now + CLOSE, ...about(flags[0]) };
        db.groups.set(group.id, group);
      }
      for (const f of flags) {
        f.group = group;
        // The deadlines of the group, unless the flag's own are later.
        if (f.ackDue) f.ackDue = Math.max(f.ackDue, group.reviewDue);
        if (f.escNext) f.escNext = f.ackDue;
        if (f.closeDue) f.closeDue = Math.max(f.closeDue, group.closeDue);
      }
    }
  };
  form("AREA", (f) => [f.ruleId, f.areaPath, f.day].join("|"), (flags) => unique(flags.map((f) => f.workerRef)).length >= AREA_WORKERS, (f) => ({ day: f.day, workerRef: null }));
  form("WORKER", (f) => [f.workerRef, f.areaPath].join("|"), (flags) => flags.length >= WORKER_FLAGS, (f) => ({ day: null, workerRef: f.workerRef }));
}

// -------------------------------------------------------------- reading

/** What happened to the decided flags of the same rule that were closest in value. */
function past(f, all) {
  const away = (x) => Math.abs(x.measured - f.measured);
  const same = all.filter((x) => x.ruleId === f.ruleId && (CONFIRMED.has(x.status) || x.status === "DISMISSED")).sort((a, b) => away(a) - away(b));
  if (same.length < ENOUGH) return null;
  const reach = away(same[Math.max(ENOUGH, Math.floor(same.length / 10)) - 1]);
  const alike = same.filter((x) => away(x) <= reach);
  const confirmed = alike.filter((x) => CONFIRMED.has(x.status)).length / alike.length;
  if (confirmed >= OFTEN) return "CONFIRMED";
  return confirmed <= 1 - OFTEN ? "DISMISSED" : null;
}

/** The highest, the lowest and three spread between them. */
function sampleOf(open) {
  const ids = [...open].sort((a, b) => times(b) - times(a) || a.id - b.id).map((f) => f.id);
  if (ids.length <= SAMPLE) return ids;
  return Array.from({ length: SAMPLE }, (_, i) => ids[Math.floor((i * (ids.length - 1)) / (SAMPLE - 1))]);
}

/** One line of the list: a group, or a flag that is in none. */
function line(flags, full, { db, canAct, allowedFrom, innocentReason, tenantId }) {
  const group = flags[0].group && !flags[0].takenOut ? flags[0].group : null;
  const open = flags.filter(isOpen);
  const facts = [...(open.length ? open : flags)].sort((a, b) => times(b) - times(a));
  const [top] = facts;
  const titles = unique(facts.map((f) => f.title));
  const ruleIds = unique(facts.map((f) => f.ruleId));
  const severity = first(SEVERITIES, facts.map((f) => f.severity));
  const escalated = open.some((f) => f.level > 1);
  const ackDueAt = earliest(open.map((f) => f.ackDue));
  const closeDueAt = earliest(open.map((f) => f.closeDue));
  const due = earliest([ackDueAt, closeDueAt]);

  const urgent = (due != null && due <= db.now + DUE_SOON) || escalated || (severity === "high" && times(top) > FAR) || (group?.kind === "WORKER" && ruleIds.length > 1);
  const before = past(top, [...db.flags.values()]);
  const lane = urgent || before === "CONFIRMED" ? "DO_NOW" : before === "DISMISSED" ? "QUICK_CHECK" : "CAN_WAIT";

  const actable = open.filter(canAct);
  const status = first(STATUSES, (actable.length ? actable : open).map((f) => f.status)) ?? "FINISHED";
  // Values of different rules or limits cannot stand in one range.
  const comparable = unique(facts.map((f) => `${f.ruleId}|${f.threshold}`)).length === 1;
  const values = facts.map((f) => f.measured);
  return {
    due,
    shown: {
      ...(group ? { id: group.id } : { flagId: top.id }),
      tenantId, kind: group?.kind ?? "SINGLE", lane, ruleIds,
      title: titles.length <= 2 ? titles.join("; ") : `${titles[0]} and ${titles.length - 1} other checks`,
      severity, status, areaPath: top.areaPath, day: group ? group.day : top.day, workerRef: group ? group.workerRef : top.workerRef, workerName: workerName(group ? group.workerRef : top.workerRef),
      openFlags: open.length, workers: unique(open.map((f) => f.workerRef).filter(Boolean)).length, escalated,
      ...(comparable ? { measuredMin: Math.min(...values), measuredMax: Math.max(...values), threshold: top.threshold } : {}),
      ackDueAt, closeDueAt, canAct: actable.length > 0, allowedActions: actable.length ? allowedFrom(status) : [],
      sampleFrom: SAMPLE_FROM, innocentReason: innocentReason(top),
      ...(full ? {
        sample: sampleOf(open),
        flags: facts.map((f) => ({
          id: f.id, rowVersion: f.rowVersion, ruleId: f.ruleId, title: f.title, workerRef: f.workerRef, workerName: workerName(f.workerRef), measured: f.measured,
          threshold: f.threshold, status: f.status, canAct: isOpen(f) && canAct(f),
        })),
      } : {}),
    },
  };
}

const inGroup = (f, id) => f.group?.id === id && !f.takenOut;

/**
 * /case/v1/_search. `ctx.flags` are the flags the user may read. With ids, each group comes with all its flags and a sample;
 * without, the open flags come as groups and single flags, by lane, then deadline, then size.
 */
export function searchGroups(ctx, criteria = {}, q = {}) {
  const wrong = ["id", "lane"].filter((k) => criteria[k] != null && !Array.isArray(criteria[k])).map((k) => `Case.${k}`);
  if (criteria.areaPath != null && !String(criteria.areaPath).endsWith("/")) wrong.push("Case.areaPath");
  const limit = q.limit === undefined ? 50 : Number(q.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) wrong.push("limit");
  const offset = q.offset === undefined ? 0 : Number(q.offset);
  if (!Number.isInteger(offset) || offset < 0) wrong.push("offset");
  if (wrong.length) ctx.fail(400, "INVALID_ENTITY", "Check the marked fields.", { fields: wrong });

  const full = Boolean(criteria.id?.length);
  const flags = ctx.flags.filter((f) => (full ? criteria.id.some((id) => inGroup(f, id)) : isOpen(f)) && (!criteria.areaPath || f.areaPath.startsWith(criteria.areaPath)));
  const lines = [...groupBy(flags, (f) => (f.group && !f.takenOut ? `G${f.group.id}` : `F${f.id}`)).values()].map((g) => line(g, full, ctx));
  lines.sort((a, b) =>
    LANES.indexOf(a.shown.lane) - LANES.indexOf(b.shown.lane) || (a.due ?? Infinity) - (b.due ?? Infinity) || b.shown.openFlags - a.shown.openFlags ||
    (a.shown.id ?? a.shown.flagId) - (b.shown.id ?? b.shown.flagId),
  );
  const all = lines.map((l) => l.shown);
  const wanted = all.filter((c) => !criteria.lane?.length || criteria.lane.includes(c.lane));
  return {
    TotalCount: wanted.length,
    Lanes: LANES.map((lane) => {
      const own = all.filter((c) => c.lane === lane);
      return { lane, cases: own.length, flags: own.reduce((n, c) => n + c.openFlags, 0) };
    }),
    Cases: wanted.slice(offset, offset + limit),
  };
}

// ------------------------------------------------------------- deciding

/** /case/v1/_update: one step for the flags the user saw. A flag that changed meanwhile is left out and named; the others go through. */
export function decideGroup(ctx, body) {
  const { fail, canAct, allowedFrom, transition } = ctx;
  const key = body.Case ?? {};
  const seen = key.flags ?? [];
  const leaving = unique(key.takeOut ?? []);
  const step = body.workflow;
  const missing = ["id", "tenantId"].filter((k) => key[k] == null).map((k) => `Case.${k}`);
  if (!missing.length && !seen.length && !leaving.length) missing.push("Case.flags");
  if (seen.length && !step?.action) missing.push("workflow.action");
  if (missing.length) fail(400, "MISSING_FIELD", "Fill in the missing fields first.", { fields: missing });
  if (key.tenantId !== ctx.tenantId) fail(400, "TENANT_ID_INVALID", "This group is not in your state.");
  const group = new Map(ctx.flags.filter((f) => inGroup(f, key.id)).map((f) => [f.id, f]));
  if (!group.size) fail(400, "NON_EXISTENT_ENTITY", "Group not found.");

  const Skipped = [];
  const takenOut = [];
  for (const id of leaving) {
    const f = group.get(id);
    if (f && canAct(f)) takenOut.push(f);
    else Skipped.push({ id, reason: f ? "NOT_ESCALATED" : "NOT_IN_CASE" });
  }
  const out = new Set(takenOut.map((f) => f.id));
  const decided = [];
  for (const { id, rowVersion } of new Map(seen.map((s) => [s.id, s])).values()) {
    if (out.has(id)) continue;
    const f = group.get(id);
    const reason = !f ? "NOT_IN_CASE" : !canAct(f) ? "NOT_ESCALATED" : f.rowVersion !== rowVersion ? "CHANGED" : allowedFrom(f.status).includes(step.action) ? null : "MOVE_NOT_ALLOWED";
    if (reason) Skipped.push({ id, reason });
    else decided.push(f);
  }
  if (step?.action === "DISMISS") {
    // One reason stands for many flags here, so it needs a note, which a single flag does not.
    if (decided.length >= SAMPLE_FROM && key.sampleChecked !== true) {
      fail(400, "MISSING_FIELD", "Look at the sample before you dismiss this many flags.", { fields: ["Case.sampleChecked"] });
    }
    if (!step.comments?.trim()) fail(400, "MISSING_FIELD", "Say why you dismiss these flags.", { fields: ["workflow.comments"] });
  }
  // All or nothing: a step that one flag refuses changes none of them.
  const before = decided.map((f) => ({ ...f, context: { ...f.context }, trail: [...f.trail] }));
  try {
    decided.forEach((f) => transition(f, { action: step.action, reasonCode: step.reasonCode, comments: step.comments, context: key.context }));
  } catch (e) {
    decided.forEach((f, i) => Object.assign(f, before[i]));
    throw e;
  }
  takenOut.forEach((f) => { f.takenOut = true; });
  // After the first decision no flag joins any more.
  if (decided.length) decided[0].group.started = true;
  return { Decided: decided.map((f) => f.id), Skipped, TakenOut: [...out], Case: searchGroups(ctx, { id: [key.id] }).Cases[0] ?? null };
}
