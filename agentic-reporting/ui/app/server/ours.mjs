// Calls from this server to our other services. None of them ever follows a redirect: what answers there would be asked by this server, not by the person.
/** For calls whose answer this server reads itself. An answer that points elsewhere counts as a fault of that service. */
export async function ours(url, init = {}) {
  const r = await fetch(url, { ...init, redirect: "manual" }); if (r.status < 300 || r.status > 399) return r;
  await r.body?.cancel().catch(() => {}); console.error("a service answered with a redirect:", new URL(url).pathname.split("/").slice(0, 3).join("/"));
  return new Response(JSON.stringify({ ok: false, code: "MOVED", error: "That service gave no answer." }), { status: 502, headers: { "content-type": "application/json" } });
}
/** The only places a browser may be sent on to: an address on this same site, given back without its host. Anything else is null. */
export function onward(location, own) {
  if (typeof location !== "string" || !location || /[\\\u0000-\u0020]/.test(location)) return null;
  if (/^\/(?!\/)/.test(location)) return location;
  try { const x = new URL(location); return own && x.origin === new URL(own).origin && !x.username && !x.password ? (x.pathname + x.search + x.hash).replace(/^\/+/, "/") : null; } catch { return null; }
}
/** Settings that say who somebody is or what they may see. With a real sign-in only the sign-in says that. */
const SAYS_WHO = /^(x[-_])?(demo[-_])?(as|role|roles|person|persona|area|areas|user|who|tenant[-_]?id|scope)$/i;
export function withoutWho(url) {
  const i = url.indexOf("?"); if (i < 0) return url; const keep = url.slice(i + 1).split("&").filter((x) => { let k = x.split("=")[0].replace(/\+/g, " "); for (let n = 0; n < 3; n++) try { k = decodeURIComponent(k); } catch { return false; } return !SAYS_WHO.test(k.trim().replace(/\[.*$/, "")); });
  return url.slice(0, i) + (keep.length ? "?" + keep.join("&") : "");
}
export const saysWho = (header) => /^x-(demo-|role|person|area|as$|user|who|scope)/i.test(header);
/** The roles without the people who hold them. */
export const noPeople = (roles) => roles?.map(({ people, ...r }) => r);
