// A made-up engine for the tests of the context: the same form of answers, no network.
export const status = { campaign: { name: "SMC made up" }, time_zone: "Africa/Lagos", clock: { at: "2026-07-14T10:00:00Z" } };
export const story = (chain, place, text, { at = "2026-07-14T08:05:00Z", role = "Field supervisor", channel = "call", more = [] } = {}) => ({ chain, events: [{ type: "report.received", at, place: `Zemebodor/Belepim/${place}`, actor: { role_label: role }, data: { text, channel } }, ...more] });
export const request = (chain, place, state, more = {}) => ({ kind: "ask", state, chain, asked_at: "2026-07-14T08:06:00Z", place: `Zemebodor/Belepim/${place}`, action: { id: "stock.request", label: "Ask the warehouse for stock" }, can_answer: false, waits_for: null, answer: null, ...more });
/** a.stories, a.items, a.answered may be changed during a test, as they change during a call. */
export function engineOf(a) {
  const asked = [], ask = async (path, { cookie, signal } = {}) => {
    asked.push([path, cookie]); if (a.throws) throw new Error("away"); if (a.hang) return new Promise((_, no) => signal?.addEventListener("abort", () => no(new Error("late"))));
    const json = path === "/api/status" ? status : path.startsWith("/api/stories") ? { stories: a.stories ?? [] } : { items: a.items ?? [], answered: a.answered ?? [] }; return { status: a.status ?? 200, json: a.status ? null : json };
  };
  return { asked, ask, stories: (cookie, o) => ask("/api/stories?last=100", { cookie, ...o }) };
}
