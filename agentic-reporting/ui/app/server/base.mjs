// The app under a path of its own on a name it shares, such as https://name/one (BASE_PATH=/one). Everything behind this line writes addresses from "/".
// Coming in, the path is taken off, and anything outside it isn't ours. Going out, redirects get it back; reading pages get theirs in read.mjs, the built page from Vite (BASE_PATH at build time).
export const BASE = process.env.BASE_PATH ?? "";
/** Real addresses on the shared name that are not ours. */
const OTHERS = /^\/superset(\/|$)/;
/** An address of ours, written from "/", as the browser needs it. */
export const under = (to, base = BASE) => (!base || !/^\/(?![/\\])/.test(to) || to === base || to.startsWith(base + "/") || OTHERS.test(to) ? to : base + to);
/** A reading page with its addresses under the path: links and forms, what its scripts fetch, load and save, and the addresses it hands them in data-… */
export const inPage = (html, base = BASE) => (base ? html.replace(/(\s(?:href|action|src|data-(?:ask|script|drill))="|url\("|fetch\("|import\("|\.href = ")\/(?!\/|superset\/)/g, `$1${base}/`) : html);
export function atBase(handle, base = BASE) {
  if (!base) return handle;
  return (req, res) => {
    if (req.url !== "/healthz") {
      const [path, ...rest] = req.url.split("?");
      if (path === base) { res.writeHead(302, { location: base + "/" + (rest.length ? "?" + rest.join("?") : ""), "cache-control": "no-store" }); return res.end(); }
      if (!path.startsWith(base + "/") || path.startsWith(base + "//")) { res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }); return res.end("There is nothing at this address."); }
      req.url = req.url.slice(base.length);
    }
    const head = res.writeHead.bind(res);
    res.writeHead = (status, a, b) => { const h = typeof a === "object" && a ? a : b; if (h) for (const k of Object.keys(h)) if (k.toLowerCase() === "location") h[k] = under(String(h[k]), base); return head(status, a, b); };
    return handle(req, res);
  };
}
