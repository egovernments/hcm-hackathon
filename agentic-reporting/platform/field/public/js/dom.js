const SVG = "http://www.w3.org/2000/svg";
/** An element with attributes and children. Text is always text, never HTML. */
export function el(name, attributes = {}, ...children) {
  const svg = ["svg", "use", "g", "rect", "text", "circle", "line", "path"].includes(name), node = svg ? document.createElementNS(SVG, name) : document.createElement(name);
  for (const [k, v] of Object.entries(attributes)) if (v !== null && v !== false) node.setAttribute(k, v === true ? "" : v);
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false)); return node;
}
export const $ = (id) => document.getElementById(id);
