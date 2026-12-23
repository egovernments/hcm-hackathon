/**
 * In-app notifications, shaped like the report service contract (`notifications/_search`), so the
 * sample list can be replaced by the API's. A notification never carries figures or personal data.
 */
import { RA } from "../../configs/reportAssistant/keys";

const EVENTS = {
  REPORT_READY: { titleCode: RA.NOTIFY_READY_TITLE, textKey: RA.NOTIFY_READY_TEXT },
  REPORT_FAILED: { titleCode: RA.NOTIFY_FAILED_TITLE, textKey: RA.NOTIFY_FAILED_TEXT },
};

/** A notification about one report run. */
export const reportNotification = (eventType, runId, createdAt) => ({
  id: `${eventType}-${runId}-${createdAt}`,
  eventType,
  ...EVENTS[eventType],
  objectRef: { type: "REPORT_RUN", id: runId },
  createdAt,
});

export const SAMPLE_NOTIFICATIONS = [
  reportNotification("REPORT_READY", "j3", "2026-12-22 17:40"),
  reportNotification("REPORT_FAILED", "j4", "2026-12-21 09:10"),
];

export const unreadCount = (notifications) => notifications.filter((item) => !item.readAt).length;

/** Marks the notifications with these ids as read, keeping the time they were first read. */
export const markRead = (notifications, ids, readAt) =>
  notifications.map((item) => (ids.includes(item.id) && !item.readAt ? { ...item, readAt } : item));

/** The ids of the reports that were running before and are completed now. */
export const newlyFinished = (before, jobs) => jobs.filter((job) => job.state === "done" && before[job.id] === "running").map((job) => job.id);
