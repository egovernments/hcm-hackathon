import { useCallback, useEffect, useRef, useState } from "react";
import { SAMPLE_NOTIFICATIONS, markRead, newlyFinished, reportNotification } from "../../services/reportAssistant/notifications";

const now = () => new Date().toLocaleString("sv").slice(0, 16);
const canAlert = () => typeof window.Notification === "function";

/**
 * The user's notifications. A report that completes adds one, and raises a desktop alert when the
 * user has allowed it. The real list will come from polling the report service.
 */
const useNotifications = (jobs, t) => {
  const [notifications, setNotifications] = useState(SAMPLE_NOTIFICATIONS);
  const [permission, setPermission] = useState(() => (canAlert() ? window.Notification.permission : "denied"));
  const states = useRef({});

  useEffect(() => {
    const added = newlyFinished(states.current, jobs).map((id) => reportNotification("REPORT_READY", id, now()));
    states.current = Object.fromEntries(jobs.map((job) => [job.id, job.state]));
    if (!added.length) return;
    setNotifications((all) => [...added, ...all]);
    if (permission === "granted") added.forEach((item) => new window.Notification(t(item.titleCode), { body: t(item.textKey), tag: item.id }));
  }, [jobs, permission, t]);

  const read = useCallback((ids) => setNotifications((all) => markRead(all, ids, now())), []);
  const askPermission = useCallback(() => window.Notification.requestPermission().then(setPermission), []);

  return { notifications, read, askPermission, canAsk: permission === "default" };
};

export default useNotifications;
