// Rules of an integrated campaign, read from project.additionalDetails. No I/O and no React here.

export const DAY = 24 * 60 * 60 * 1000;
export const GIVEN = "ADMINISTRATION_SUCCESS";

export const NOT_GIVEN_REASONS = [
  { status: "BENEFICIARY_ABSENT", label: "Not at home" },
  { status: "BENEFICIARY_REFUSED", label: "Refused" },
  { status: "NOT_ADMINISTERED", label: "Unwell or other reason" },
];

const startOfDay = (time) => new Date(time).setHours(0, 0, 0, 0);
const endOfDay = (time) => new Date(time).setHours(23, 59, 59, 999);
const within = (now, start, end) => now >= startOfDay(start) && now <= endOfDay(end);

/** The tasks configured for this boundary. A project of an ordinary campaign has one: its project type. */
export function tasksOf(project) {
  const details = project?.additionalDetails ?? {};
  if (details.integratedTasks?.length) {
    // Project dates can be changed after creation, so a task never runs outside them.
    return details.integratedTasks.map((task) => ({
      ...task,
      startDate: Math.max(task.startDate, project.startDate ?? task.startDate),
      endDate: Math.min(task.endDate, project.endDate ?? task.endDate),
    }));
  }
  const rule = details.projectType;
  return rule ? [{ code: rule.code, name: rule.name, startDate: project.startDate, endDate: project.endDate, projectType: rule }] : [];
}

/** "open", "upcoming" or "ended". The end date counts as a full working day. */
export function phaseOf(task, now) {
  if (now < startOfDay(task.startDate)) return "upcoming";
  return now > endOfDay(task.endDate) ? "ended" : "open";
}

export function ageInMonths(dateOfBirth, now) {
  const [day, month, year] = dateOfBirth.split("/").map(Number);
  const today = new Date(now);
  const months = (today.getFullYear() - year) * 12 + today.getMonth() - (month - 1);
  return Math.max(0, today.getDate() < day ? months - 1 : months);
}

/** Birth date for an age given in whole months, in the dd/MM/yyyy form the individual service takes. */
export function birthDateFor(months, now) {
  const today = new Date(now);
  const first = new Date(today.getFullYear(), today.getMonth() - months, 1);
  const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const day = Math.min(today.getDate(), lastDay);
  return [day, first.getMonth() + 1].map((part) => String(part).padStart(2, "0")).join("/") + `/${first.getFullYear()}`;
}

const COMPARE = {
  "<=": (a, b) => a <= b, "<": (a, b) => a < b, ">=": (a, b) => a >= b, ">": (a, b) => a > b,
  "==": (a, b) => String(a) === String(b), "!=": (a, b) => String(a) !== String(b),
};

/**
 * Evaluates a doseCriteria condition as the campaign console writes it, e.g. "3<=ageandage<=11".
 * Attributes this app does not collect are returned in `unknown`; such a rule never matches.
 */
export function evaluateCondition(condition, attributes) {
  const unknown = [];
  const valueOf = (token) => {
    if (/^-?\d+(\.\d+)?$/.test(token)) return Number(token);
    if (token in attributes) return attributes[token];
    return undefined;
  };
  const parts = (condition ?? "").split("and").map((part) => part.trim()).filter(Boolean);
  const match = parts.every((part) => {
    const tokens = part.split(/(<=|>=|==|!=|<|>)/).map((token) => token.trim());
    if (tokens.length < 3) { unknown.push(part); return false; }
    for (let i = 0; i + 2 < tokens.length; i += 2) {
      const [left, operator, right] = tokens.slice(i, i + 3);
      const a = valueOf(left);
      // The right side of == is a literal such as MALE
      const b = valueOf(right) ?? (/^[=!]=$/.test(operator) ? right : undefined);
      if (a === undefined || b === undefined) { unknown.push(a === undefined ? left : right); return false; }
      if (!COMPARE[operator](a, b)) return false;
    }
    return true;
  });
  return { match: match && unknown.length === 0, unknown };
}

const fieldsOf = (record) => Object.fromEntries((record.additionalFields?.fields ?? []).map(({ key, value }) => [key, value]));

/** Which campaign task, round and dose a saved health-project task belongs to. */
export function describeRecord(record, tasks) {
  const fields = fieldsOf(record);
  const products = new Set((record.resources ?? []).map((resource) => resource.productVariantId));
  // Records saved by an app that does not know integrated campaigns carry no task code
  const code = fields.integratedTaskCode ?? tasks.find((task) => task.projectType.resources?.some((r) => products.has(r.productVariantId)))?.code;
  return { code, cycle: Number(fields.cycleIndex ?? 1), dose: Number(fields.doseIndex ?? 1), status: record.status, time: record.actualEndDate ?? record.auditDetails?.createdTime ?? 0 };
}

/** The first dose rule that fits the person, or the attributes that were missing to tell. */
function matchDose(delivery, member, now) {
  const attributes = { age: ageInMonths(member.dateOfBirth, now), gender: member.gender };
  const checks = (delivery.doseCriteria ?? []).map((criteria) => ({ criteria, ...evaluateCondition(criteria.condition, attributes) }));
  const matched = checks.find((check) => check.match);
  return matched ? { products: matched.criteria.ProductVariants ?? [] } : { unknown: [...new Set(checks.flatMap((check) => check.unknown))] };
}

/**
 * What to do for one person and one task today:
 * due | done | ineligible | waiting (next dose later) | closed (task or round not running today)
 */
export function nextStep(task, member, records, now) {
  if (phaseOf(task, now) !== "open") return { state: "closed" };
  const cycles = task.projectType.cycles ?? [];
  const cycle = cycles.find((c) => c.startDate && c.endDate ? within(now, c.startDate, c.endDate) : true);
  if (!cycle) return { state: "closed" };

  const mine = records.filter((r) => r.code === task.code && r.cycle === Number(cycle.id)).sort((a, b) => b.time - a.time);
  let previous = null;
  for (const delivery of cycle.deliveries ?? []) {
    const attempts = mine.filter((r) => r.dose === Number(delivery.id));
    const given = attempts.find((r) => r.status === GIVEN);
    if (given) { previous = given; continue; }

    const waitDays = Number(delivery.mandatoryWaitSinceLastDeliveryInDays ?? 0);
    if (previous && startOfDay(now) < startOfDay(previous.time + waitDays * DAY)) {
      return { state: "waiting", from: startOfDay(previous.time + waitDays * DAY) };
    }
    const { products, unknown } = matchDose(delivery, member, now);
    if (!products) return { state: "ineligible", unknown };
    return { state: "due", cycle: Number(cycle.id), dose: Number(delivery.id), deliveryStrategy: delivery.deliveryStrategy ?? "DIRECT", products, attempt: attempts[0] ?? null };
  }
  return previous ? { state: "done", time: previous.time } : { state: "closed" };
}

/** Every person x task of a household with its next step, and what is left to do. */
export function householdWork(household, tasks, now) {
  const members = household.members.map((member) => ({
    ...member,
    steps: tasks.map((task) => ({ task, ...nextStep(task, member, member.records, now) })),
  }));
  const steps = members.flatMap((member) => member.steps);
  const due = steps.filter((step) => step.state === "due" && !step.attempt).length;
  const followUp = steps.filter((step) => step.state === "due" && step.attempt).length;
  const done = steps.filter((step) => step.state === "done").length;
  const status = due ? "due" : followUp ? "followUp" : done ? "complete" : "nothing";
  return { members, due, followUp, done, status };
}

/** Per task: people given it on this day, people tried but not given, and people still to reach. */
export function daySummary(households, tasks, now) {
  return tasks.map((task) => {
    const row = { task, given: 0, notGiven: 0, left: 0 };
    for (const member of households.flatMap((household) => household.members)) {
      const today = member.records.filter((r) => r.code === task.code && within(now, r.time, r.time)).sort((a, b) => b.time - a.time);
      const step = nextStep(task, member, member.records, now);
      if (today.some((r) => r.status === GIVEN)) row.given += 1;
      else if (today.length) row.notGiven += 1;
      if (step.state === "due" && !today.length) row.left += 1;
    }
    return row;
  });
}
