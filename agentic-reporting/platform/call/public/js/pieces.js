// Cuts what the desk says into pieces that can be read at a glance, and tells which one is being heard. Pure functions, so tests need no browser.
export const ROOM = 84, PACE = 15; // characters in one piece; characters a second, as long as nobody knows how long the sound is

/** Whole sentences where they fit, otherwise cut after a comma or between words. Put together again they are the text. */
export function pieces(text, room = ROOM) {
  const out = []; let now = "";
  const put = (t) => { if (now && `${now} ${t}`.length > room) { out.push(now); now = ""; } now = now ? `${now} ${t}` : t; };
  for (const s of text.trim().split(/(?<=[.!?…])\s+/)) {
    if (s.length <= room) { put(s); continue; }
    if (now) { out.push(now); now = ""; } let rest = s;
    while (rest.length > room) { const head = rest.slice(0, room + 1); let cut = head.lastIndexOf(", ") + 1; if (cut < room / 2) cut = head.lastIndexOf(" "); if (cut <= 0) cut = room; out.push(rest.slice(0, cut).trim()); rest = rest.slice(cut).trim(); }
    now = rest;
  }
  if (now) out.push(now); return out;
}
/** How many sentences belong into the list: the desk's running one, and what the caller says to it, stand only in the subtitles until the desk begins the next. */
export const past = (said) => { const i = said.findLastIndex((s) => s.who === "desk"); return i < 0 ? said.length : i; };
/** Which piece is heard `seconds` after the sound began. total: how long all of it takes, or null while more sound is coming. */
export function at(cut, seconds, total) {
  const all = cut.reduce((n, p) => n + p.length, 0), upTo = total ? (seconds / total) * all : seconds * PACE; let n = 0;
  for (let i = 0; i < cut.length; i++) { n += cut[i].length; if (upTo < n) return i; } return Math.max(0, cut.length - 1);
}
