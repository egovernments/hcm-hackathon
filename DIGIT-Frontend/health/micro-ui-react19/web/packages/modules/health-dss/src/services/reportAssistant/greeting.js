/** What the closed chat button says by itself, and when it may. */
import { RA } from "../../configs/reportAssistant/keys";
import { fill } from "./insights";

const OFTEN = 3;
const FOLD_SECONDS = 12;
const COVERAGE = "COVERAGE_BY_BOUNDARY";

const isScheduled = (code, schedules) => schedules.some((item) => item.templateCode === code);

/** The report the user makes by hand again and again without having scheduled it. */
const repeated = (runs, schedules, names) => {
  const byHand = runs.filter((run) => run.trigger !== "SCHEDULE").map((run) => run.templateCode);
  return byHand.find((code) => names[code] && byHand.filter((other) => other === code).length >= OFTEN && !isScheduled(code, schedules));
};

/**
 * The most useful thing to say, or null. `since` is when the page was opened: what came later
 * has already been announced as a notification. `behind` is the finding about areas behind, with its `area`.
 */
export const chooseGreeting = ({ notifications, runs, schedules, behind, names, canSchedule, since }, t) => {
  const isReady = (item) => item.eventType === "REPORT_READY" && !item.readAt && Date.parse(item.createdAt) < since;
  const ready = notifications.find((item) => isReady(item) && runs.some((run) => run.id === item.objectRef.id));
  if (ready) {
    const { id, templateCode } = runs.find((run) => run.id === ready.objectRef.id);
    const text = fill(t(RA.GREET_READY), { report: names[templateCode] || templateCode });
    return { text, yes: RA.GREET_YES, runId: id, notificationId: ready.id };
  }
  if (behind?.values?.behindCount > 0 && behind.values.areaCount && names[COVERAGE]) {
    return {
      text: fill(t(RA.GREET_BEHIND), { ...behind.values, area: behind.area }),
      yes: RA.GREET_YES,
      templateCode: COVERAGE,
      insightId: behind.id,
    };
  }
  const often = canSchedule && repeated(runs, schedules, names);
  return often ? { text: fill(t(RA.GREET_REPEAT), { report: names[often] }), yes: RA.GREET_YES_SCHEDULE, templateCode: often } : null;
};

/** What to say once a report was made in the chat, or null. The `run` is what the schedule starts from. */
export const chooseFollowUp = (run, { schedules, names, canSchedule }, t) =>
  canSchedule && names[run.templateCode] && !isScheduled(run.templateCode, schedules)
    ? { text: fill(t(RA.GREET_WEEKLY), { report: names[run.templateCode] }), yes: RA.GREET_YES_SCHEDULE, run }
    : null;

/** Never over a window, while the user types, or on a page nobody looks at. */
export const mayGreet = (page) =>
  !page.hidden &&
  !page.querySelector('[role="dialog"], [aria-modal="true"]') &&
  !page.activeElement?.matches("input, textarea, select, [contenteditable='true']");

/** Folds the greeting once it has been left alone for a while. Returns how to stop waiting. */
export const foldWhenIdle = (isHeld, fold) => {
  let idle = 0;
  const timer = setInterval(() => {
    idle = isHeld() ? 0 : idle + 1;
    if (idle === FOLD_SECONDS) fold();
  }, 1000);
  return () => clearInterval(timer);
};
