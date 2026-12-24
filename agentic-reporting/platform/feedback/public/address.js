// What may be kept of an address and of a name. The page and the service use this same file, so a pin finds its screen again.
const KEEP = /^(place|tab|view|page|campaign|report|template)$/;
/** Never a screen: signing in or out would happen to whoever opens the comment, and this page inside itself shows nothing. */
const NO_SCREEN = /(^|\/)(auth|feedback)(\/|$)/i;
/** Only the address of a screen inside our own site, or null. Behind "?" only a few short values stay: a question somebody typed is no address. Checked after the browser's own tidying up, because "/.//x" turns into "//x", another site. */
export function addressOnly(v) {
  if (typeof v !== "string" || !v.startsWith("/") || v.length > 2000 || /[\\\p{Cc}]/u.test(v)) return null;
  let u, path; try { u = new URL(v, "http://here"); path = decodeURIComponent(u.pathname); } catch { return null; }
  if (u.origin !== "http://here" || /\/\/|\\/.test(path) || NO_SCREEN.test(path)) return null;
  const clean = (q) => { const out = new URLSearchParams(); for (const [k, x] of new URLSearchParams(q)) if (KEEP.test(k) && x.length <= 80) out.append(k, x); const s = out.toString(); return s && `?${s}`; };
  const [h, q] = u.hash.split("?"), known = /^#(\/[^=]*|[\w-]{1,60})$/.test(h) ? h + (q ? clean(q) : "") : "";
  return (u.pathname + clean(u.search) + known).slice(0, 400);
}
/** The name of a button or heading may be kept, never a figure: every number goes. */
export const nameOnly = (v) => (typeof v === "string" ? v.replace(/\p{N}+(?:[.,]\p{N}+)*(?:\s?%)?/gu, "#").replace(/\s+/g, " ").trim().slice(0, 80) : "");
