/**
 * In-app notifications, shaped like the report service contract (`notifications/_search`), so the
 * sample list can be replaced by the API's. A notification never carries figures or personal data.
 */
import { RA } from "../../configs/reportAssistant/keys";
import { NOTIFICATION_ICON } from "./notificationIcon";
import { labelOf } from "./reportSpec";

const EVENTS = {
  REPORT_READY: { titleCode: RA.NOTIFY_READY_TITLE, textKey: RA.NOTIFY_READY_TEXT },
  REPORT_FAILED: { titleCode: RA.NOTIFY_FAILED_TITLE, textKey: RA.NOTIFY_FAILED_TEXT },
  REPORT_SHARED: { titleCode: RA.NOTIFY_SHARED_TITLE, textKey: RA.NOTIFY_SHARED_TEXT },
  ALERT_FIRED: { titleCode: RA.NOTIFY_ALERT_TITLE, textKey: RA.NOTIFY_ALERT_TEXT },
  SCHEDULE_SUSPENDED: { titleCode: RA.NOTIFY_PAUSED_TITLE, textKey: RA.NOTIFY_PAUSED_TEXT },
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

/**
 * The unread notifications that came after `seen`, and the `seen` to keep for the next time.
 * Without one, this is the first look: what is already there is old and is not announced.
 */
export const freshNotifications = (notifications, seen) => {
  const newest = Math.max(Number(seen) || 0, ...notifications.map((item) => Date.parse(item.createdAt)));
  const first = seen === null || seen === undefined;
  return { fresh: first ? [] : notifications.filter((item) => !item.readAt && Date.parse(item.createdAt) > Number(seen)), seen: String(newest) };
};

/** What to say about new notifications: the one there is, or how many. Never a report's name or figures. */
export const announcement = (items, t) => {
  if (!items.length) return null;
  const [item] = items;
  if (items.length > 1) return { title: t(RA.NOTIFICATIONS), text: t(RA.NOTIFY_MANY).replace("{count}", items.length), tag: `many-${item.id}` };
  const event = EVENTS[item.eventType];
  return { title: event ? t(event.titleCode) : labelOf(t, item.titleCode), text: event ? t(event.textKey) : "", tag: item.id };
};

const SOON_MS = 5000;
const EXPECT_MS = 600000;

/** A report just asked for: its notification is looked for more often, for a while. */
export const expectReport = (id, now) => ({ id, until: now + EXPECT_MS });

/** Milliseconds until the notifications are asked for again. */
export const pollDelay = (notifications, expected, seconds, now) => {
  const waiting = expected && now < expected.until && !notifications?.some((item) => item.objectRef.id === expected.id);
  return waiting ? Math.min(SOON_MS, seconds * 1000) : seconds * 1000;
};

/** Whether to offer desktop messages: not answered in the browser yet, and not put off with "Not now". */
export const offersDesktop = (permission, declined) => permission === "default" && !declined;

/** A desktop message that stays until clicked or closed; null when the user has not allowed them or the browser cannot show one from a page. */
export const raiseDesktop = (Desktop, message, onOpen) => {
  if (!message || Desktop?.permission !== "granted") return null;
  try {
    // The tag keeps two open tabs from showing the same message twice.
    const shown = new Desktop(message.title, { body: message.text, tag: message.tag, icon: NOTIFICATION_ICON, requireInteraction: true });
    shown.onclick = () => {
      shown.close();
      onOpen();
    };
    return shown;
  } catch {
    return null;
  }
};
