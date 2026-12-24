/** What the closed chat button says by itself, and when it may. */
import { RA } from "../../configs/reportAssistant/keys";
import { fill } from "./insights";
import { notLast } from "./shown";

const OFTEN = 3;
const FOLD_SECONDS = 12;
const COVERAGE = "COVERAGE_BY_BOUNDARY";

const isScheduled = (code, schedules) => schedules.some((item) => item.templateCode === code);

/** The report the user makes by hand again and again without having scheduled it. */
const repeated = (runs, schedules, names) => {
  const byHand = runs.filter((run) => run.trigger !== "SCHEDULE").map((run) => run.templateCode);
  return byHand.find((code) => names[code] && byHand.filter((other) => other === code).length >= OFTEN && !isScheduled(code, schedules));
};

/** What there is to say, the most useful first, each with a `code` of its own. */
const greetings = ({ notifications, runs, schedules, behind, names, canSchedule, since }, t) => {
  const isReady = (item) => item.eventType === "REPORT_READY" && !item.readAt && Date.parse(item.createdAt) < since;
  const ready = notifications.find((item) => isReady(item) && runs.some((run) => run.id === item.objectRef.id));
  const made = ready && runs.find((run) => run.id === ready.objectRef.id);
  const often = canSchedule && repeated(runs, schedules, names);
  return [
    made && {
      code: `READY-${made.id}`,
      text: fill(t(RA.GREET_READY), { report: names[made.templateCode] || made.templateCode }),
      yes: RA.GREET_YES,
      runId: made.id,
      notificationId: ready.id,
    },
    behind?.values?.behindCount > 0 &&
      behind.values.areaCount &&
      names[COVERAGE] && {
        code: behind.id,
        text: fill(t(RA.GREET_BEHIND), { ...behind.values, area: behind.area }),
        yes: RA.GREET_YES,
        templateCode: COVERAGE,
        insightId: behind.id,
      },
    often && { code: `REPEAT-${often}`, text: fill(t(RA.GREET_REPEAT), { report: names[often] }), yes: RA.GREET_YES_SCHEDULE, templateCode: often },
  ].filter(Boolean);
};

/**
 * The most useful thing to say that was not said last time, or null. `since` is when the page was opened: what came
 * later has already been announced as a notification. `behind` is the finding about areas behind, with its `area`;
 * `history` are the codes said before.
 */
export const chooseGreeting = ({ history = [], ...facts }, t) => notLast(greetings(facts, t), history, ({ code }) => code)[0] || null;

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
