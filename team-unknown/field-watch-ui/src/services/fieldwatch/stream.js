import { MOCK_PROFILE, USE_MOCK, apiBase, hasToken } from "../http.js";

/**
 * Listen for live changes (GET /api/stream). Calls onEvent({ type, data })
 * with type "flag", "clock" or "reset", and onStatus with "live" when the
 * stream is open, "retrying" while it reconnects, or "polling" when there is
 * no stream (not built yet, or refused), so the caller refreshes on a timer.
 * Returns a function that stops listening.
 */
export function openStream(onEvent, onStatus = () => {}) {
  if (MOCK_PROFILE === "engine") {
    // The engine has no stream yet.
    const timer = setTimeout(() => onStatus("polling"), 0);
    return () => clearTimeout(timer);
  }
  if (USE_MOCK) {
    let stop = () => {};
    let closed = false;
    import("../../mock/server.js").then(({ subscribe }) => {
      if (closed) return;
      stop = subscribe(onEvent);
      onStatus("live");
    });
    return () => {
      closed = true;
      stop();
    };
  }

  if (hasToken()) {
    // Engine sign-in puts a token in the Authorization header, which
    // EventSource cannot send, so the engine would refuse the stream.
    const timer = setTimeout(() => onStatus("polling"), 0);
    return () => clearTimeout(timer);
  }

  const source = new EventSource(`${apiBase()}/api/stream`, { withCredentials: true });
  const relay = (type) => (e) => {
    try {
      onEvent({ type, data: JSON.parse(e.data) });
    } catch {
      // Ignore a malformed event; the next one or the fallback poll catches up.
    }
  };
  source.addEventListener("flag", relay("flag"));
  source.addEventListener("clock", relay("clock"));
  source.addEventListener("reset", relay("reset"));
  source.onopen = () => onStatus("live");
  // EventSource reconnects by itself after a dropped connection, but gives up
  // for good on an HTTP error such as 404 (no stream yet) or 401.
  source.onerror = () => onStatus(source.readyState === EventSource.CLOSED ? "polling" : "retrying");
  return () => source.close();
}
