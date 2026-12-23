// The result of many rounds: our own gain first, as a range, then the three cases it comes from.
import { el } from "./dom.js";
import { later, often, range, tenth, whole } from "./words.js";

/** A range as a bar with its middle, on a scale that is the same for all bars on the page. The thin line stands at 0. */
const bar = (s, kind, [from, to], at = (n) => (100 * (n - from)) / (to - from)) => el("svg", { class: "range", viewBox: "0 0 100 10", preserveAspectRatio: "none", "aria-hidden": "true" }, el("rect", { class: "ground", width: 100, height: 10 }), el("rect", { class: kind, x: at(s.low), y: 2, width: Math.max(0.6, at(s.high) - at(s.low)), height: 6 }), el("rect", { class: "zero", x: at(0) - 0.15, width: 0.3, height: 10 }), el("rect", { class: "middle", x: at(s.middle) - 0.5, width: 1, height: 10 }));
const line = (scale, name, s, kind, now) => el("div", { class: `bar${now ? " now-row" : ""}` }, el("span", {}, name), bar(s, kind, scale), el("span", {}, el("b", {}, whole(s.middle)), ` (${range(s)})`));
const cell = (s, write) => el("td", {}, s.middle === null ? "–" : [el("b", { class: "mid" }, write(s.middle)), el("small", {}, range(s, write))]);
const more = (title, ...inside) => el("details", {}, el("summary", {}, el("span", { class: "dg-i", "data-i": "down" }), title), el("div", { class: "stack" }, inside));

/** read: the delay somebody has chosen, if any. of: how many rounds there will be in the end. */
export function showResult(s, { read, of }) {
  const { delays, plain } = s;
  const all = [s.phones.treated, s.ours.treated, ...delays.map((d) => d.treated)], scale = [Math.min(-60, ...all.map((x) => x.low)), Math.max(260, ...all.map((x) => x.high))];
  return [
    el("div", { class: "block" }, el("h3", { class: "dg-h3" }, "What the engine adds depends on how long reports lie unread"),
      el("p", { class: "meta" }, "More children treated in four days than with HCM on phones, when somebody reads the report and acts:"),
      el("div", { class: "bars" }, delays.map((d) => line(scale, later(d.read), d.treated, "ours", d.read === read))),
      el("p", { class: "meta" }, "The dark mark is the middle, the bar holds 8 of 10 rounds, the thin line is zero. If somebody reads every report the same evening, the engine adds nothing. It can even fall behind, because on some evenings nobody says yes.")),
    el("div", { class: "block" }, el("h3", { class: "dg-h3" }, "Three cases, side by side"), el("div", { class: "dg-table-wrap" }, el("table", { class: "dg-table dg-table-dense cases" },
      el("thead", {}, el("tr", {}, ["After four days", "Paper", "HCM on phones", "Phones and engine"].map((t) => el("th", { scope: "col" }, t)))), el("tbody", {},
        [["Children treated", "treated", whole], ["Families who were out and never revisited", "neverBack", whole], ["Days until a problem was acted on", "toAct", tenth]].map(([name, key, write]) => el("tr", {}, el("th", { scope: "row" }, name), ["paper", "hcm", "engine"].map((c) => cell(s[c][key], write))))))),
      el("p", { class: "meta" }, "These ranges are wide because distances and other guesses differ from round to round. So compare within the same round:"),
      el("div", { class: "bars" }, line(scale, "Phones instead of paper", s.phones.treated, "theirs"), line(scale, "Engine on top of phones", s.ours.treated, "ours")),
      el("p", {}, el("b", {}, "Only the last line is the engine's."), " The step from paper to phones is HCM's. ", often(s.ours, s.rounds))),
    more("Why some rounds end with fewer children", el("p", {}, "We looked at ten such rounds one by one. In four, nobody said yes on an evening that mattered. In three, workers were kept back for second visits while other teams still had families nobody had visited. In two, helpers came from a team that later stopped going out. In one, helpers went to a team that was still waiting for medicine."),
      el("p", {}, "So the plan now has one rule: helpers first go where nobody has been yet. It applies whoever reads the report."),
      el("p", {}, `With the rule the engine adds ${whole(s.ours.treated.middle)} children (${range(s.ours.treated)}), without it ${whole(plain.treated.middle)} (${range(plain.treated)}), in the same rounds. The other causes are still there.`),
      el("p", {}, el("b", {}, "The rule has a price: "), `the engine's lead in families revisited is ${whole(s.ours.neverBack.middle)} with it and ${whole(plain.neverBack.middle)} without it. Over 1,000 rounds with our guesses it fell from 22 to 4.`)),
    el("p", { class: "meta" }, `From ${whole(s.rounds)}${s.rounds < of ? ` of ${whole(of)}` : ""} simulated rounds, each run in all three cases.`),
  ];
}
