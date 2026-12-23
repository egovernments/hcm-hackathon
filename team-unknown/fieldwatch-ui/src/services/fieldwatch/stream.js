import { USE_MOCK, openDigitStream } from "../http.js";

const RETRY_MS = 5000;

/**
 * Read server-sent events from a fetch body: "event:flag\ndata:{...}\n\n".
 * Calls onMessage(type, data) for each complete message.
 */
export async function readEvents(body, onMessage) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n?/g, "\n");
    let end;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let type = "message";
      const data = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) type = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      if (!data.length) continue;
      try {
        onMessage(type, JSON.parse(data.join("\n")));
      } catch {
        // Ignore a malformed message; the next one or the fallback poll catches up.
      }
    }
  }
}

/**
 * Listen for live changes (POST /fieldwatch/flag/v1/_stream). Calls
 * onEvent({ type, data }) with type "flag" (data { id, change, status,
 * rowVersion }), and in the full mock also "clock" and "reset". Calls
 * onStatus with "live" when the stream is open, "retrying" while it
 * reconnects, or "polling" when there is no stream (not built yet, refused,
 * or 503 TOO_MANY_OPEN), so the caller refreshes on a timer. Returns a
 * function that stops listening.
 */
export function openStream(onEvent, onStatus = () => {}) {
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

  const abort = new AbortController();
  let timer = null;
  const connect = async (again) => {
    if (again) onStatus("retrying");
    let res;
    try {
      res = await openDigitStream("/flag/v1/_stream", abort.signal);
    } catch {
      if (!abort.signal.aborted) timer = setTimeout(() => connect(true), RETRY_MS);
      return;
    }
    // 404 (not built yet), 401, 403 or 503: refresh on a timer instead.
    if (!res.ok || !res.body) {
      onStatus("polling");
      return;
    }
    onStatus("live");
    try {
      await readEvents(res.body, (type, data) => onEvent({ type, data }));
    } catch {
      // Dropped; reconnect below.
    }
    if (!abort.signal.aborted) timer = setTimeout(() => connect(true), RETRY_MS);
  };
  connect(false);
  return () => {
    abort.abort();
    clearTimeout(timer);
  };
}
