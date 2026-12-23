// Small helpers to build the page without a framework.
export function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'text') node.textContent = v;
    else if (k === 'style') node.style.cssText = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return node;
}
const ICONS = {
  mic: 'M12 15a3.5 3.5 0 0 0 3.5-3.5v-5a3.5 3.5 0 0 0-7 0v5A3.5 3.5 0 0 0 12 15Zm-6.5-3.5a6.5 6.5 0 0 0 13 0M12 18v3',
  send: 'M5 12h14M13 6l6 6-6 6', close: 'M6 6l12 12M18 6 6 18', fresh: 'M11 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5M18 3.5l2.500 2.500L12 14.500 9 15l.5-3L18 3.500Z',
  sound: 'M5 9.5v5h3.5L13 18V6L8.5 9.5H5ZM16.5 9a4.5 4.5 0 0 1 0 6', stop: 'M7 7h10v10H7z',
  up: 'M7 11v8H4v-8h3Zm0 0 4-7c1.500 0 2.500 1 2.200 2.600L12.700 10H18a2 2 0 0 1 2 2.400l-1.100 5A2 2 0 0 1 17 19H7', down: 'M7 13V5H4v8h3Zm0 0 4 7c1.500 0 2.500-1 2.200-2.600L12.700 14H18a2 2 0 0 0 2-2.400l-1.100-5A2 2 0 0 0 17 5H7',
  ask: 'M4 5.500h16v11h-9L6.500 20v-3.500H4z M8 9.500h8 M8 12.700h5',
};
export function icon(name, size = 20) { return drawn(ICONS[name], size); }
// A line drawing from its path, with the same line weight as the calendar website.
export function drawn(d, size = 20) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}
