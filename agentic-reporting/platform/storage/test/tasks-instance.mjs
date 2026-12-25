// The tasks service by itself, for tests: its own port, its own folder, and files kept in memory instead of SeaweedFS unless STORE=s3.
import { appendFileSync } from "node:fs"; import { join } from "node:path";
import { reportMaker, taskRoutes, Tasks } from "../lib/tasks.mjs"; import { browser } from "../lib/signin.mjs"; import { json, serve } from "../lib/web.mjs"; import { put, remove, signGet } from "../lib/s3.mjs";
const { PORT, DIR, RENDERER, BRIDGE = process.env.BRIDGE_URL ?? "http://127.0.0.1:8521", FILE_MS = "600000", STORE } = process.env, address = `http://127.0.0.1:${PORT}`, kept = new Map();
const signIn = browser({ client: "storage", baseUrl: process.env.FILES_URL ?? "http://127.0.0.1:8528", audience: ["storage", "tests"] }), pages = [process.env.SUPERSET_URL ?? "http://127.0.0.1:8517"];
const tasks = new Tasks({ dir: join(DIR, "tasks"), address, sources: ["reports.example.test"], fileMs: () => Number(FILE_MS), log: (o) => appendFileSync(join(DIR, "log.jsonl"), JSON.stringify(o) + "\n"), makers: { report: reportMaker({ renderer: RENDERER, bridge: BRIDGE, seconds: Number(process.env.SECONDS ?? 60), slowAfter: Number(process.env.SLOW ?? 45) }) },
  store: STORE === "s3" ? { put: (k, b, type) => put("reports", k, b, type), remove: (k) => remove("reports", k), link: (k, n) => signGet("reports", k, 60, n) } : { put: async (k, b) => kept.set(k, b), remove: async (k) => kept.delete(k), link: async (k) => `${address}/kept/${k}` } });
const routes = taskRoutes({ tasks, signIn, login: process.env.FILES_URL ?? "http://127.0.0.1:8528", pages });
serve({ port: Number(PORT), origins: pages, csp: "default-src 'none'", handler: async (req, res, url) => { if (await routes(req, res, url)) return; if (url.pathname === "/kept-count") return json(res, 200, { n: kept.size }); json(res, 404, {}); } });
setInterval(() => tasks.sweep(), 300);
