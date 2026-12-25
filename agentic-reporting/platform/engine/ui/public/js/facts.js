// Facts and messages, shown the same way in a request and in a story.
import { h, simulated } from "./dom.js";
import { measured, known, factLabel, place, CHANNEL } from "./words.js";
import { moment } from "./time.js";

export function facts(list) {
  if (!list?.length) return h("p", { class: "dg-hint" }, "No figures were used.");
  // That the data is made up stands once above; a single value is marked only where HCM can't report it (it carries a note).
  return [list.some((f) => f.stand_in) && h("p", { class: "dg-hint" }, "Made-up sample data"), h("dl", { class: "facts figures" }, list.map((f) => h("div", null, h("dt", null, factLabel(f)),
    h("dd", null, h("b", { class: known(f) ? null : "unknown" }, measured(f)), f.stand_in && f.note && simulated()),
      h("dd", { class: "from" }, null, [f.place && place(f.place), known(f) ? f.as_of && moment(f.as_of) : f.reason, f.source].filter(Boolean).join(" · ")))))];
}
export const way = (connector) => (CHANNEL[connector] ? `by ${CHANNEL[connector]}` : "");
