// Words, dates, numbers and names, the same on every part of the page.
import { el } from '/assistant/parts/dom.js';

export { el };
export const UNKNOWN = 'not known';
export const known = (v) => v !== null && v !== undefined;
export const num = (v) => (known(v) ? v.toLocaleString('en-GB') : UNKNOWN);
export const count = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
export const first = (text) => (text ? text[0].toUpperCase() + text.slice(1) : UNKNOWN);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const month = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const date = (d, year = true) => (d ? `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}${year ? ` ${d.slice(0, 4)}` : ''}` : UNKNOWN);
// Short dates for the chart, whose axis already says which year it is.
export const spanShort = (a, b) => (!a || !b ? UNKNOWN : a === b ? date(a, false) : `${a.slice(0, 7) === b.slice(0, 7) ? Number(a.slice(8, 10)) : date(a, false)} to ${date(b, false)}`);
export const span = (a, b) => (!a || !b ? UNKNOWN : a === b ? date(a) : `${a.slice(0, 7) === b.slice(0, 7) ? Number(a.slice(8, 10)) : date(a, a.slice(0, 4) !== b.slice(0, 4))} to ${date(b)}`);
export const time = (at) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// With names hidden, an organisation keeps one number on the whole page.
let hidden = false;
const secret = new Map();
export const hideNames = (on) => { hidden = on; };
export const who = (name) => { if (!name) return 'Organisation not given'; if (!hidden) return name; if (!secret.has(name)) secret.set(name, `Organisation ${secret.size + 1}`); return secret.get(name); };
export const plain = (text, names) => (hidden && text ? [...names].sort((a, b) => b.length - a.length).reduce((t, name) => t.replaceAll(name, who(name)), text) : text);
