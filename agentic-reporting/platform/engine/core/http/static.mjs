// The pages: ui/public at / and ui/shared at /shared/. Read only, and nothing outside these two folders, but for one file: the rule for writing
// percentages, which ui/public/js/percent.js links to, so that a page never has a second copy of it.
import { readFile, realpath } from "node:fs/promises";
import { extname, join, sep } from "node:path";
import { HttpError, send } from "./answer.mjs";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json; charset=utf-8", ".ico": "image/x-icon" };
const PERCENT = join(import.meta.dirname, "../../../../app/catalogue/figures.mjs");
export function makeStatic({ pages, shared }) {
  return async (path, res, head) => {
    const missing = () => new HttpError(404, "not_found", "There is no such page.");
    let p; try { p = decodeURIComponent(path); } catch { throw missing(); }
    if (/[\0\\]/.test(p) || p.split("/").some((x) => x.startsWith("."))) throw missing();
    const [root, rest] = p.startsWith("/shared/") ? [shared, p.slice(8)] : [pages, p === "/" ? "index.html" : p.slice(1)], type = TYPES[extname(rest)];
    if (!type) throw missing();
    let body;
    try { const base = await realpath(root), file = await realpath(join(base, rest)); if (!file.startsWith(base + sep) && !(p === "/js/percent.js" && file === (await realpath(PERCENT)))) throw missing(); body = await readFile(file); }
    catch (e) { if (["ENOENT", "ENOTDIR", "EISDIR"].includes(e.code)) throw missing(); throw e; }
    send(res, 200, head ? Buffer.alloc(0) : body, { "content-type": type });
  };
}
