// Loaded into each private data server before anything else (node --import). It gives every statement the id of the request it was made for:
// in ClickHouse as log_comment, unless the chat's turn number stands there already, and in a file a day beside the questions.
// `sql` is null when the question had a value that its line leaves out, or when the statement names a column that is closed to somebody. lenspack itself stays as it is.
import { AsyncLocalStorage } from "node:async_hooks";
import http from "node:http";
import { dayFiles, filledIn, namesOne, withId } from "./asked.mjs";
const asking = new AsyncLocalStorage(), at = process.env.ASKED_DATABASE, closed = namesOne((process.env.ASKED_CLOSED ?? "").split(",").filter(Boolean)), files = process.env.ASKED_DIR ? dayFiles(process.env.ASKED_DIR, "sql") : null;
if (at && files) {
  const emit = http.Server.prototype.emit, plain = globalThis.fetch;
  http.Server.prototype.emit = function (name, req, ...more) { const id = name === "request" ? req.headers["x-asked-id"] : null; return /^[\w-]{8,60}$/.test(id ?? "") ? asking.run({ id, cut: req.headers["x-asked-cut"] === "1" }, () => emit.call(this, name, req, ...more)) : emit.call(this, name, req, ...more); };
  globalThis.fetch = async (to, o) => {
    const { id, cut } = asking.getStore() ?? {}; if (!id || typeof to !== "string" || !to.startsWith(at) || typeof o?.body !== "string") return plain(to, o);
    const t = Date.now(), note = (ok) => files.write({ at: new Date(t).toISOString(), id, ok, ms: Date.now() - t, sql: cut || closed(o.body) ? null : filledIn(o.body, to).slice(0, 20_000) });
    try { const r = await plain(withId(to, id), o); note(r.ok); return r; } catch (e) { note(false); throw e; }
  };
}
