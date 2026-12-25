// What the page shows, as its address: dates, result, page of the list and the opened answer. So a reload, a way through the sign-in or a sent link comes back to the same place.
const DAY = /^\d{4}-\d\d-\d\d$/, RESULTS = ["finished", "stopped", "limit", "error"];
export function read(search) {
  const q = new URLSearchParams(search), fits = (k, ok) => { const v = q.get(k) ?? ""; return ok(v) ? v : ""; };
  return { from: fits("from", (v) => DAY.test(v)), to: fits("to", (v) => DAY.test(v)), result: fits("result", (v) => RESULTS.includes(v)), offset: Number(fits("offset", (v) => /^\d{1,6}$/.test(v))), open: fits("open", (v) => /^[\w-]{1,80}$/.test(v)) };
}
/** Only what differs from the first look, so the plain address stays plain. */
export const write = (s) => { const q = new URLSearchParams(Object.entries(s).filter(([, v]) => v).map(([k, v]) => [k, String(v)])).toString(); return q ? `?${q}` : ""; };
