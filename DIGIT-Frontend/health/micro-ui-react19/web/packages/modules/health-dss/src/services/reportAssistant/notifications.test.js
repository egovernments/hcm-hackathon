import { expect, test } from "vitest";
import { RA } from "../../configs/reportAssistant/keys";
import { SAMPLE_NOTIFICATIONS, markRead, newlyFinished, reportNotification, unreadCount } from "./notifications";

test("a notification points at its report and carries only wording keys", () => {
  const notification = reportNotification("REPORT_READY", "run-1", "2026-12-23 19:00");
  expect(notification.objectRef).toEqual({ type: "REPORT_RUN", id: "run-1" });
  expect(notification.titleCode).toBe(RA.NOTIFY_READY_TITLE);
  expect(notification.textKey).toBe(RA.NOTIFY_READY_TEXT);
});

test("reading a notification lowers the unread count", () => {
  const [first] = SAMPLE_NOTIFICATIONS;
  const read = markRead(SAMPLE_NOTIFICATIONS, [first.id], "now");
  expect(unreadCount(read)).toBe(unreadCount(SAMPLE_NOTIFICATIONS) - 1);
  expect(markRead(read, [first.id], "later")[0].readAt).toBe("now");
});

test("only reports that have just completed are announced", () => {
  const jobs = [
    { id: "a", state: "done" },
    { id: "b", state: "done" },
    { id: "c", state: "running" },
  ];
  expect(newlyFinished({ a: "running", b: "done", c: "running" }, jobs)).toEqual(["a"]);
  expect(newlyFinished({}, jobs)).toEqual([]);
});
