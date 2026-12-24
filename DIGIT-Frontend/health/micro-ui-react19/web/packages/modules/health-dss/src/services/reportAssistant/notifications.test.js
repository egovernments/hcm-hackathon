import { expect, test } from "vitest";
import { RA } from "../../configs/reportAssistant/keys";
import {
  SAMPLE_NOTIFICATIONS,
  announcement,
  expectReport,
  freshNotifications,
  markRead,
  newlyFinished,
  offersDesktop,
  pollDelay,
  raiseDesktop,
  reportNotification,
  unreadCount,
} from "./notifications";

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

const t = (key) => (key === RA.NOTIFY_MANY ? "{count} new" : key);
const item = (id, createdAt, more) => ({ id, eventType: "REPORT_READY", objectRef: { type: "REPORT_RUN", id: `run-${id}` }, createdAt, ...more });

test("what is there on the first load is not announced, what comes later is, once", () => {
  const old = item("a", "2026-12-20T10:00:00Z");
  const later = item("b", "2026-12-20T10:05:00.5Z");
  const first = freshNotifications([old], null);
  expect(first.fresh).toEqual([]);
  const second = freshNotifications([later, old], first.seen);
  expect(second.fresh).toEqual([later]);
  expect(freshNotifications([later, old], second.seen).fresh).toEqual([]);
});

test("the first notification of a user who had none is announced", () => {
  const { seen } = freshNotifications([], null);
  expect(freshNotifications([item("a", "2026-12-20T10:00:00Z")], seen).fresh).toHaveLength(1);
});

test("a notification already read elsewhere is not announced", () => {
  expect(freshNotifications([item("a", "2026-12-20T10:00:00Z", { readAt: "2026-12-20T10:01:00Z" })], "0").fresh).toEqual([]);
});

test("one notification is named by its event, several are one summary", () => {
  const shared = item("a", "2026-12-20T10:00:00Z", { eventType: "REPORT_SHARED", text: "from the service" });
  expect(announcement([], t)).toBeNull();
  expect(announcement([shared], t)).toEqual({ title: RA.NOTIFY_SHARED_TITLE, text: RA.NOTIFY_SHARED_TEXT, tag: "a" });
  expect(announcement([shared, item("b", "2026-12-20T10:00:00Z")], t).text).toBe("2 new");
});

test("the inbox is asked more often until the report asked for is announced, but not for ever", () => {
  const expected = expectReport("run-a", 1000);
  expect(pollDelay([], expected, 60, 2000)).toBe(5000);
  expect(pollDelay([item("a", "2026-12-20T10:00:00Z")], expected, 60, 2000)).toBe(60000);
  expect(pollDelay([], expected, 60, expected.until)).toBe(60000);
  expect(pollDelay(undefined, null, 30, 0)).toBe(30000);
});

test("a desktop message needs permission and survives a browser that refuses it", () => {
  const made = [];
  class Desktop {
    static permission = "granted";
    constructor(title, options) {
      made.push({ title, ...options });
    }
  }
  const message = { title: "T", text: "B", tag: "a" };
  expect(raiseDesktop(Desktop, message, () => {})).toBeInstanceOf(Desktop);
  expect(made).toEqual([{ title: "T", body: "B", tag: "a", requireInteraction: true, icon: expect.stringMatching(/^data:image\/png;base64,/) }]);
  expect(raiseDesktop({ permission: "default" }, message, () => {})).toBeNull();
  expect(raiseDesktop(undefined, message, () => {})).toBeNull();
  const refuses = Object.assign(
    function Refuses() {
      throw new TypeError("use a service worker");
    },
    { permission: "granted" },
  );
  expect(raiseDesktop(refuses, message, () => {})).toBeNull();
});

test("desktop messages are offered until the user answers or puts them off", () => {
  expect(offersDesktop("default", null)).toBe(true);
  expect(offersDesktop("default", "true")).toBe(false);
  expect(offersDesktop("granted", null)).toBe(false);
  expect(offersDesktop("denied", null)).toBe(false);
});
