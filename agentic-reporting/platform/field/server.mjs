// Serves the page of the field simulation, and nothing else: no data, no writing. FIELD_HOST and FIELD_PORT say where.
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { makeStatic } from "../engine/core/http/static.mjs";
import { send } from "../engine/core/http/answer.mjs";

const at = (p) => fileURLToPath(new URL(p, import.meta.url)), files = makeStatic({ pages: at("public"), shared: at("../../ui/shared") });
const host = process.env.FIELD_HOST ?? "127.0.0.1", port = Number(process.env.FIELD_PORT ?? 18595);
const server = createServer(async (req, res) => {
  try {
    if (!["GET", "HEAD"].includes(req.method)) return send(res, 405, { error: { code: "method", text: "This page can only be read." } });
    const path = req.url.split("?")[0];
    if (path === "/health") return send(res, 200, { ok: true, name: "hack-field" });
    await files(path, res, req.method === "HEAD");
  } catch (e) { if (!e.status) console.error(e); send(res, e.status ?? 500, { error: { code: e.code ?? "error", text: e.status ? e.message : "Something went wrong here." } }); }
});
server.listen(port, host, () => console.log(`field simulation: http://${host}:${port}`));
