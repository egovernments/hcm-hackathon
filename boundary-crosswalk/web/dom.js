// Small helpers for building the page. Text always goes in with textContent, never as markup.

const SVG = "http://www.w3.org/2000/svg";

export function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  apply(node, options);
  children.forEach((child) => child && node.append(child));
  return node;
}

export function svg(tag, attributes = {}, children = []) {
  const node = document.createElementNS(SVG, tag);
  Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, String(value)));
  children.forEach((child) => child && node.append(child));
  return node;
}

function apply(node, { text, className, attributes, on, hidden }) {
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  if (hidden) node.hidden = true;
  Object.entries(attributes || {}).forEach(([name, value]) => node.setAttribute(name, String(value)));
  Object.entries(on || {}).forEach(([event, handler]) => node.addEventListener(event, handler));
}

export function clear(node) {
  node.replaceChildren();
  return node;
}

export const byId = (id) => document.getElementById(id);

// A term with its hint, shown on hover and on keyboard focus, in the same words every time.
export function hinted(word, hint) {
  const tip = el("span", { text: hint, className: "tip", attributes: { role: "tooltip" } });
  return el("span", { className: "hint", attributes: { tabindex: "0" } }, [document.createTextNode(word), tip]);
}

// The colour-and-pattern swatch of a chosen area: a small square filled with its pattern.
export function swatch(position, size = 14) {
  return svg("svg", { class: "swatch", width: size, height: size, viewBox: "0 0 14 14", "aria-hidden": "true", focusable: "false" }, [
    svg("rect", { x: 0.5, y: 0.5, width: 13, height: 13, rx: 2, fill: `url(#fill-${position})`, class: `ink-${position}` }),
  ]);
}

// One <pattern> per position: a light tint with strokes in the area's colour.
export function definePatterns(defs, styles) {
  clear(defs);
  styles.forEach((style, position) => {
    const mark = { stroke: style.color, "stroke-width": 1.6, fill: "none" };
    const dot = { fill: style.color };
    const shapes = {
      solid: [svg("rect", { width: 8, height: 8, fill: style.color })],
      stripes: [svg("path", { d: "M-2 2L2 -2M0 8L8 0M6 10L10 6", ...mark })],
      "stripes-back": [svg("path", { d: "M-2 6L2 10M0 0L8 8M6 -2L10 2", ...mark })],
      dots: [svg("circle", { cx: 2, cy: 2, r: 1.3, ...dot }), svg("circle", { cx: 6, cy: 6, r: 1.3, ...dot })],
      "dots-large": [svg("circle", { cx: 4, cy: 4, r: 2.4, ...dot })],
      bars: [svg("path", { d: "M2 0V8M6 0V8", ...mark })],
      "bars-wide": [svg("path", { d: "M4 0V8", ...mark, "stroke-width": 3 })],
      cross: [svg("path", { d: "M0 0L8 8M8 0L0 8", ...mark })],
      rings: [svg("circle", { cx: 4, cy: 4, r: 2.6, ...mark })],
      zigzag: [svg("path", { d: "M0 6L2 2L4 6L6 2L8 6", ...mark })],
      grid: [svg("path", { d: "M0 4H8M4 0V8", ...mark })],
      checks: [svg("rect", { width: 4, height: 4, ...dot }), svg("rect", { x: 4, y: 4, width: 4, height: 4, ...dot })],
    }[style.pattern];
    const tint = svg("rect", { width: 8, height: 8, fill: style.color, opacity: style.pattern === "solid" ? 1 : 0.14 });
    defs.append(svg("pattern", { id: `fill-${position}`, width: 8, height: 8, patternUnits: "userSpaceOnUse" }, [tint, ...shapes]));
    // The same marks with no tint, for laying one area's pattern over another's.
    defs.append(svg("pattern", { id: `mark-${position}`, width: 8, height: 8, patternUnits: "userSpaceOnUse" }, shapes.map((shape) => shape.cloneNode(true))));
  });
}
