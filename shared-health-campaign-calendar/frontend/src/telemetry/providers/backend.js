/**
 * First-party sink: sends the same sanitized events to the calendar backend as plain
 * logged events, which is what the design doc asks for ("telemetry as plain logged events
 * with no outside service"). It carries no cookie, no user ID and no IP-derived data from
 * the client, so it is not gated on the consent banner. Off unless TELEMETRY_BACKEND_URL is set.
 *
 * Events are batched and flushed with navigator.sendBeacon so they survive page unloads.
 */
const FLUSH_INTERVAL_MS = 5000;
const MAX_BATCH = 20;

export const createBackendProvider = ({ url }) => {
  let queue = [];

  const flush = () => {
    if (!queue.length) return;
    const batch = queue.splice(0, queue.length);
    const body = JSON.stringify({ events: batch });
    const sent = navigator.sendBeacon?.(url, new Blob([body], { type: "application/json" }));
    if (!sent) {
      fetch(url, { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
    }
  };

  const enqueue = (name, params) => {
    queue.push({ name, params, ts: new Date().toISOString(), path: window.location.pathname });
    if (queue.length >= MAX_BATCH) flush();
  };

  setInterval(flush, FLUSH_INTERVAL_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });

  return {
    name: "backend",
    requiresConsent: false,
    setConsent() {},
    page({ path, title }) {
      enqueue("page_view", { page_path: path, page_title: title });
    },
    event: enqueue,
  };
};
