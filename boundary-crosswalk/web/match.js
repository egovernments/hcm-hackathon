// The panel "Which villages are the same?": the maps to compare, then the answer as a
// headline, a card per village, the block for the merged campaign and the call behind it.
// What it compares comes from the seed file; every number comes from the service.

import { Problem, call } from "./api.js";
import { byId, clear, el, svg } from "./dom.js";
import { problem } from "./logic.js";
import { HOUSE, headline, leftOver, matchBody, matchCards, matchDiagram, meanings, sharedMap, villagesText } from "./match-logic.js";
import { reuse } from "./results.js";

const LEGEND = [
  { kind: "first", text: (config) => `Only on the ${config.reference.name}` },
  { kind: "second", text: () => "Only on the other map" },
  { kind: "both", text: () => "On both: the shared cells" },
];
let config = null;
let asked = 0;
let shownView = "shared"; // which picture of the answer is showing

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

// One shared map of made-up ground: sea, land, each map's village outlines in its own line,
// and a house per map at each village, coloured by map. Colour is never the only sign: each
// map's outline has its own dash, and every house has its code under it.
function sharedMapCard(answer) {
  const view = sharedMap(answer, config);
  if (!view) return null;
  const frame = svg("svg", { class: "shared-map", viewBox: `0 0 ${view.width} ${view.height}`, width: view.width, height: view.height, role: "img", "aria-label": view.text, focusable: "false" }, [
    svg("rect", { x: 0, y: 0, width: view.width, height: view.height, rx: 10, class: "sea" }),
    svg("path", { d: view.land, class: "coast" }),
    svg("path", { d: view.land, class: "land" }),
  ]);
  for (let line = 90; line < view.width; line += 90) frame.append(svg("line", { x1: line, y1: 0, x2: line, y2: view.height, class: "graticule" }));
  for (let line = 90; line < view.height; line += 90) frame.append(svg("line", { x1: 0, y1: line, x2: view.width, y2: line, class: "graticule" }));
  const north = svg("text", { x: view.width - 30, y: 52, class: "north" });
  north.textContent = "N";
  frame.append(svg("path", { d: `M${view.width - 30} 14l8 20h-16Z`, class: "north-arrow" }), north);
  view.maps.forEach((map) => map.places.forEach((place) => place.paths.forEach((d) => frame.append(svg("path", { d, class: `map-area map-area-${map.index}` })))));
  // A patch of land under each house and its words, so no outline runs through them.
  view.maps.forEach((map) => map.places.forEach((place) => frame.append(svg("rect", { x: place.x - HOUSE.half, y: place.y - HOUSE.above, width: 2 * HOUSE.half, height: HOUSE.above + HOUSE.below, rx: 7, class: "house-ground" }))));
  view.maps.forEach((map) =>
    map.places.forEach((place) => {
      const name = svg("text", { x: place.x, y: place.y + 28, class: "map-code" });
      name.textContent = place.code;
      frame.append(svg("path", { d: `M${place.x - 17} ${place.y - 3}L${place.x} ${place.y - 19}L${place.x + 17} ${place.y - 3}ZM${place.x - 12} ${place.y - 3}h24v15h-24Z`, class: `shared-house shared-house-${map.index}` }), name);
      if (place.score) {
        const score = svg("text", { x: place.x, y: place.y - 23, class: `shared-score shared-score-${place.score.band}` });
        score.textContent = place.score.label;
        frame.append(score);
      }
    }),
  );
  const key = el("ul", { className: "match-legend", attributes: { "aria-label": "How each map is drawn" } }, view.maps.map((map) =>
    el("li", {}, [
      svg("svg", { class: "map-key", viewBox: "0 0 62 22", width: 62, height: 22, "aria-hidden": "true", focusable: "false" }, [
        svg("path", { d: "M11 12L20 3L29 12ZM13.5 12h13v8h-13Z", class: `shared-house shared-house-${map.index}` }),
        svg("line", { x1: 34, y1: 12, x2: 60, y2: 12, class: `map-area map-area-${map.index}` }),
      ]),
      el("span", { text: map.reference ? `${map.name}: every other map is compared with it` : map.name }),
    ]),
  ));
  // Places with no partner that lie outside the picture: named in their map's colour, and by
  // their map's name too, so colour is not the only sign.
  const away = view.elsewhere.length
    ? el("p", { className: "elsewhere" }, [
        document.createTextNode("Elsewhere, with no partner: "),
        ...view.elsewhere.flatMap((item, n) => [n ? document.createTextNode("; ") : null, el("strong", { className: `map-name-${item.index}`, text: item.codes.join(", ") }), document.createTextNode(` on the ${item.name}`)]),
        document.createTextNode("."),
      ])
    : null;
  const notes = view.missing.map((line) => el("p", { className: "muted", text: line }));
  return el("div", { className: "shared-view" }, [
    el("p", { className: "muted", text: "Every map is drawn on the same ground. Where houses of different colours stand together, the maps agree that it is one village; the number over a house is its confidence with the " + config.reference.name + ". This is made-up ground, a diagram and not a real map." }),
    el("div", { className: "diagram-scroll", attributes: { tabindex: "0", role: "group", "aria-label": "The shared map. Scroll sideways on a narrow screen." } }, [frame]),
    key,
    away,
    ...notes,
  ]);
}

// A house: a roof and a wall, centred on its spot.
function house(cx, cy, kind) {
  return svg("path", { d: `M${cx - 15} ${cy - 2}L${cx} ${cy - 17}L${cx + 15} ${cy - 2}ZM${cx - 11} ${cy - 2}h22v13h-22Z`, class: `map-house map-house-${kind}` });
}

// The villages of each map as houses, a row per village of the reference map, and a line to
// each partner with the confidence on it. The line's dash says the label too, so colour is
// never the only sign.
function pairsView(answer) {
  const view = matchDiagram(answer, config);
  if (!view.houses.length) return null;
  const frame = svg("svg", { class: view.columns.length > 2 ? "match-diagram three" : "match-diagram", viewBox: `-8 0 ${view.width + 16} ${view.height}`, role: "img", "aria-label": view.text, focusable: "false" });
  view.columns.forEach((column) => {
    const title = svg("text", { x: column.x, y: 22, class: column.reference ? "map-title reference" : "map-title" });
    title.textContent = column.name;
    frame.append(svg("rect", { x: column.x - 75, y: 34, width: 150, height: view.height - 38, rx: 8, class: column.reference ? "map-ground reference" : "map-ground" }), title);
  });
  if (view.divider !== null) frame.append(svg("line", { x1: 0, y1: view.divider, x2: view.width, y2: view.divider, class: "map-divider" }));
  view.links.forEach((link) => {
    const towards = link.x2 > link.x1 ? 1 : -1;
    frame.append(svg("line", { x1: link.x1 + towards * 24, y1: link.y1, x2: link.x2 - towards * 24, y2: link.y2, class: `map-link map-link-${link.band}` }));
  });
  view.houses.forEach((item) => {
    const name = svg("text", { x: item.x, y: item.y + 27, class: `map-code map-code-${item.kind}` });
    name.textContent = item.note ? `${item.code} · ${item.note}` : item.code;
    frame.append(house(item.x, item.y, item.kind), name);
  });
  view.links.forEach((link) => {
    const [mx, my] = [(link.x1 + link.x2) / 2, (link.y1 + link.y2) / 2];
    const wide = link.label.length > 4 ? 64 : 48;
    const score = svg("text", { x: mx, y: my + 5, class: "map-score" });
    score.textContent = link.label;
    frame.append(svg("rect", { x: mx - wide / 2, y: my - 13, width: wide, height: 26, rx: 13, class: `map-score-back map-score-back-${link.band}` }), score);
  });
  const key = el("ul", { className: "match-legend", attributes: { "aria-label": "How the lines are drawn" } }, [
    ["same", "Same: a solid line"],
    ["close", "Close: a dashed line"],
    ["weak", "Weak: a dotted line"],
    ...(view.links.some((link) => link.band === "none") ? [["none", "No overlap to measure: a faint line with the distance"]] : []),
  ].map(([band, words]) => el("li", {}, [svg("svg", { class: "map-key", viewBox: "0 0 44 10", width: 44, height: 10, "aria-hidden": "true", focusable: "false" }, [svg("line", { x1: 2, y1: 5, x2: 42, y2: 5, class: `map-link map-link-${band}` })]), el("span", { text: words })])));
  return el("div", { className: "pairs-view" }, [
    el("p", { className: "muted", text: "A house is a village. A line joins a village to its partner on another map, with the confidence on it." }),
    el("div", { className: "diagram-scroll", attributes: { tabindex: "0", role: "group", "aria-label": "The diagram. Scroll sideways on a narrow screen." } }, [frame]),
    key,
  ]);
}

// The picture of the answer, two ways: every map on one shared map, or the maps side by side
// with a line between partners. The visitor's choice is kept while they tick other maps.
function diagramCard(answer) {
  const views = [
    { key: "shared", label: "On one shared map", build: () => sharedMapCard(answer) },
    { key: "pairs", label: "Side by side, joined by lines", build: () => pairsView(answer) },
  ].map((view) => ({ ...view, node: view.build() })).filter((view) => view.node);
  if (!views.length) return null;
  if (!views.some((view) => view.key === shownView)) shownView = views[0].key;
  const choice = el("fieldset", { className: "ask view-choice" }, [el("legend", { className: "visually-hidden", text: "How to draw it" })]);
  const show = () => views.forEach((view) => { view.node.hidden = view.key !== shownView; });
  views.forEach((view) => {
    const input = el("input", { attributes: { type: "radio", name: "match-view", value: view.key } });
    input.checked = view.key === shownView;
    input.addEventListener("change", () => {
      shownView = view.key;
      show();
    });
    choice.append(el("label", {}, [input, document.createTextNode(` ${view.label}`)]));
  });
  show();
  return el("div", { className: "card maps-card" }, [el("h3", { text: "The same villages on each map" }), views.length > 1 ? choice : null, ...views.map((view) => view.node)]);
}

function meaningsCard(answer) {
  const list = el("dl", { className: "meanings" });
  meanings(answer).forEach((item) => list.append(el("dt", { text: item.term }), el("dd", { text: item.meaning })));
  return el("div", { className: "card" }, [el("h3", { text: "What the numbers mean" }), list]);
}

// One partner: its code and label, then the figures. How they were counted is one click away.
function partnerBlock(partner) {
  const chip = partner.band ? el("span", { className: `match-band match-band-${partner.band.key}` }, [el("strong", { text: partner.band.label })]) : null;
  const head = el("p", { className: "partner-head" }, [el("span", { className: "partner-code", text: partner.code }), chip]);
  const rows = el("dl", { className: "figures" });
  partner.figures.forEach((figure) => rows.append(el("dt", { text: figure.label }), el("dd", { text: figure.value })));
  const note = partner.note ? el("p", { className: "partner-note", text: partner.note }) : null;
  const working = partner.picture
    ? el("details", { className: "match-working" }, [el("summary", { text: "Show the working" }), picture(partner.picture, partner.pictureText), el("p", { className: "sum", text: partner.arithmetic }), legend()])
    : null;
  return el("li", { className: "partner" }, [head, partner.figures.length ? rows : null, note, working]);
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
  if (card.group) parts.push(el("p", { className: "group-line", text: card.group, attributes: card.groupWorking ? { title: card.groupWorking } : {} }));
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
    diagramCard(answer),
    cards.length ? meaningsCard(answer) : el("div", { className: "card empty" }, [el("p", { text: "No village of these maps could be compared." })]),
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
