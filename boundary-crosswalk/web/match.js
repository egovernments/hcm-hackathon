// The panel "Which villages are the same?": the maps to compare, then the answer as a
// headline, a card per village, the block for the merged campaign and the call behind it.
// What it compares comes from the seed file; every number comes from the service.

import { Problem, call } from "./api.js";
import { byId, clear, el, svg } from "./dom.js";
import { problem } from "./logic.js";
import { headline, leftOver, matchBody, matchCards, villagesText } from "./match-logic.js";
import { reuse } from "./results.js";

const LEGEND = [
  { kind: "first", text: (config) => `Only on the ${config.reference.name}` },
  { kind: "second", text: () => "Only on the other map" },
  { kind: "both", text: () => "On both: the shared cells" },
];
let config = null;
let asked = 0;

const body = () => byId("match-body");
const ticked = () => [...byId("match-maps").querySelectorAll("input:checked:not(:disabled)")].map((box) => box.value);

function swatch(kind) {
  return svg("svg", { class: "match-swatch", viewBox: "0 0 3 3", width: 18, height: 18, "aria-hidden": "true", focusable: "false" }, [
    svg("rect", { x: 0, y: 0, width: 3, height: 3, fill: `url(#match-${kind})` }),
  ]);
}

function legend() {
  const list = el("ul", { className: "match-legend", attributes: { "aria-label": "How the pictures are drawn" } });
  LEGEND.forEach((item) => list.append(el("li", {}, [swatch(item.kind), el("span", { text: item.text(config) })])));
  return list;
}

// The two shapes on one grid, as the service drew them: one rectangle per run of squares.
function picture(drawn, text) {
  const frame = svg("svg", { class: "match-picture", viewBox: `0 0 ${drawn.columns} ${drawn.rows}`, role: "img", "aria-label": text, focusable: "false" }, [
    svg("rect", { x: 0, y: 0, width: drawn.columns, height: drawn.rows, class: "match-ground" }),
  ]);
  drawn.runs.forEach((run) => frame.append(svg("rect", { x: run.start, y: run.row, width: run.length, height: 1, fill: `url(#match-${run.kind})` })));
  return frame;
}

function partnerBlock(partner) {
  const chip = partner.band ? el("span", { className: `match-band match-band-${partner.band.key}` }, [el("strong", { text: partner.band.label }), document.createTextNode(` · ${partner.band.meaning}`)]) : null;
  const head = el("p", { className: "partner-head" }, [el("span", { className: "partner-code", text: partner.code }), chip]);
  const lines = [partner.arithmetic, partner.shares, partner.note, partner.distance].filter(Boolean);
  const words = el("div", { className: "partner-words" }, [head, ...lines.map((line, index) => el("p", { className: index === 0 && partner.arithmetic ? "sum" : "", text: line }))]);
  return el("li", { className: "partner" }, [partner.picture ? picture(partner.picture, partner.pictureText) : null, words]);
}

function villageCard(card) {
  const parts = [el("h4", {}, [el("span", { className: "village-code", text: card.code }), el("span", { className: "row-meta", text: ` on the ${card.map}` })])];
  if (card.why) parts.push(el("p", { className: "match-why", text: card.why }));
  card.maps.forEach((map) => {
    parts.push(el("p", { className: "map-name", text: map.name }));
    if (map.none) parts.push(el("p", { className: "muted", text: map.none }));
    if (map.split) parts.push(el("p", { className: "split", text: map.split }));
    if (map.partners.length) parts.push(el("ul", { className: map.partners.length > 1 ? "partners side-by-side" : "partners" }, map.partners.map(partnerBlock)));
  });
  if (card.group) parts.push(el("p", { className: "group-line", text: card.group }));
  return el("li", { className: "card village-card" }, parts);
}

function villagesBox(answer) {
  const block = el("pre", { className: "code", text: villagesText(answer), attributes: { tabindex: "0", "aria-label": "The villages block, as answered" } });
  const copied = el("span", { className: "muted", attributes: { role: "status" } });
  const copy = el("button", { className: "small", text: "Copy the villages block", attributes: { type: "button" } });
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(block.textContent);
      copied.textContent = "Copied.";
    } catch {
      copied.textContent = "Could not copy. Select the text and copy it yourself.";
    }
  });
  return el("div", { className: "card" }, [
    el("h3", { text: "What goes into the merged campaign" }),
    el("p", { text: "This is the villages block exactly as the service answered it. A person reviews it, and it goes into the merged campaign's configuration in project-factory, where a weak match is recorded in the campaign's notes." }),
    block,
    el("div", { className: "row-actions" }, [copy, copied]),
  ]);
}

// The partner sentences as the headline; the rest of the summary behind a closed disclosure.
function summaryCard(answer) {
  const { lead, more } = headline(answer, config);
  const figures = more.length ? el("details", { className: "more-figures" }, [el("summary", { text: "More figures" }), el("ul", { className: "plain" }, more.map((line) => el("li", { text: line })))]) : null;
  return el("div", { className: "card answer" }, [el("ul", { className: "match-summary" }, lead.map((line) => el("li", { text: line }))), figures]);
}

function message(title, next) {
  clear(body()).append(el("div", { className: "card empty" }, [el("h3", { text: title }), el("p", { text: next })]));
}

async function ask() {
  const maps = ticked();
  const mine = (asked += 1);
  if (!maps.length) {
    message("Tick another map", `Tick at least one more map to compare with the ${config.reference.name}.`);
    return;
  }
  const sent = matchBody(config, maps);
  body().setAttribute("aria-busy", "true");
  if (!body().childElementCount) message("Comparing the maps…", "Laying each pair of shapes on one grid.");
  let answer;
  try {
    answer = await call("/match", sent);
  } catch (error) {
    if (mine !== asked) return;
    const said = error instanceof Problem ? problem(error.status, error.code) : problem(500, null);
    message(said.title, error instanceof Problem && error.status === 404 ? "The made-up maps for this panel are not on this service." : said.next);
    return;
  } finally {
    if (mine === asked) body().removeAttribute("aria-busy");
  }
  if (mine !== asked) return; // another choice was made while this one was on its way
  const cards = matchCards(answer, config);
  const rest = leftOver(answer, config);
  clear(body()).append(
    summaryCard(answer),
    cards.length ? legend() : el("div", { className: "card empty" }, [el("p", { text: "No village of these maps could be compared." })]),
    el("ul", { className: "village-cards" }, cards.map(villageCard)),
    rest.length ? el("div", { className: "card" }, [el("h3", { text: "On the other maps, with no partner" }), el("ul", { className: "plain" }, rest.map((line) => el("li", { text: line })))]) : null,
    villagesBox(answer),
    reuse("/match", sent, answer),
  );
}

// Bring the panel into view, as a question card or a tour step asks.
export function showMatch() {
  if (!config) return;
  byId("match").scrollIntoView({ behavior: "smooth", block: "start" });
  byId("match-title").focus({ preventScroll: true });
}

// Show the panel for a seed tenant whose examples describe one; hide it otherwise.
export function startMatch(described) {
  config = described || null;
  byId("match").hidden = !config;
  if (!config) return;
  byId("match-lead").textContent = config.lead;
  const maps = clear(byId("match-maps"));
  maps.append(el("legend", { text: "Maps to compare" }));
  const box = (map, fixed) => {
    const input = el("input", { attributes: { type: "checkbox", value: map.hierarchyType } });
    input.checked = fixed || Boolean(map.selected);
    input.disabled = fixed;
    input.addEventListener("change", ask);
    return el("label", {}, [input, document.createTextNode(fixed ? ` ${map.name}: every other map is compared with this one` : ` ${map.name}`)]);
  };
  maps.append(box(config.reference, true), ...config.others.map((map) => box(map, false)));
  clear(body());
  ask();
}
