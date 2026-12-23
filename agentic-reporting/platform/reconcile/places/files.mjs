// PDF, Word and Excel, made by the export service from a report that asks one figure per part. Each part is titled with a code, so its figure can be found again.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ROOT } from "../lib/pack.mjs";
import { HEADLINE } from "../lib/list.mjs";
import { dataUpTo } from "../lib/names.mjs";
import { DATA, HEADERS, ask, filters, time } from "./service.mjs";
import { printed } from "./page.mjs";

const HOME = join(ROOT, "services/export"), PY = process.env.RECONCILE_EXPORT_PYTHON ?? join(HOME, ".venv/bin/python"), run = promisify(execFile);
export const freePort = () => new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
export async function healthy(url, child, seconds = 60) {
  for (let i = 0; i < seconds * 4; i++) { if (child.exitCode !== null) throw new Error(`the copy for ${url} stopped by itself`); if (await fetch(url).then((r) => r.ok, () => false)) return; await new Promise((r) => setTimeout(r, 250)); }
  throw new Error(`no answer from ${url}`);
}
const zoneOf = (campaign) => { const z = JSON.parse(readFileSync(join(HOME, "config.json"), "utf8")).time_zones; return z[campaign] ?? z.default; };
/** Our own export service from the code in this folder, unless RECONCILE_EXPORT names one that runs. */
async function open(dir) {
  if (process.env.RECONCILE_EXPORT) return { url: process.env.RECONCILE_EXPORT, close() {} };
  const port = await freePort(), url = `http://127.0.0.1:${port}`, env = { ...process.env, EXPORT_HOST: "127.0.0.1", EXPORT_PORT: String(port), EXPORT_LENS: DATA, EXPORT_TMP: join(dir, "tmp"), EXPORT_WRITER_KEY_FILE: join(dir, "none"), PYTHONDONTWRITEBYTECODE: "1" };
  const child = spawn(PY, ["server.py"], { cwd: HOME, env, stdio: "ignore" }); await healthy(`${url}/healthz`, child); return { url, close: () => child.kill() };
}
const CODE = /^QX\d{3}(,.*)?$/; // a report about some dates adds them to each title
const code = (i) => `QX${String(i).padStart(3, "0")}`;
const spec = (s, measures) => ({ id: "reconcile", title: "Reconcile", campaign: s.campaign, audience: "internal", filters: filters(s), sections: measures.map((m, i) => ({ id: `k${i}`, title: code(i), show: "kpi", query: { kind: "value", measure: m, ...time(s) } })) });
/** Codes stand above their figures in a row of cards: "QX000  QX001" and, under it, "89.6%  15,190". */
export function fromCards(lines) {
  const out = new Map(); let codes = [];
  for (const l of lines) {
    const cells = l.trim().split(/\s{2,}|\t/).filter(Boolean); if (!cells.length) continue;
    if (cells.every((c) => CODE.test(c))) { codes = cells.map((c) => c.slice(0, 5)); continue; }
    if (codes.length && cells.every((c) => /^(\w+ )?20\d\d$/.test(c))) continue; // the end of a title that needed two lines
    if (codes.length && cells.length === codes.length) codes.forEach((c, i) => out.set(c, cells[i]));
    codes = [];
  }
  return out;
}
export async function files(scopes, measures, answers) {
  const names = new Map(), times = [], dir = mkdtempSync(join(tmpdir(), "reconcile-")), out = { Excel: new Map(), PDF: new Map(), Word: new Map() }, problems = [], x = await open(dir);
  const make = async (s, format, list) => {
    let r; for (let n = 0; n < 8; n++) { // busy with other people's files: theirs go first
      r = await fetch(`${x.url}/render`, { method: "POST", headers: HEADERS, body: JSON.stringify({ spec: spec(s, list), format }), signal: AbortSignal.timeout(120_000) }); if (r.status !== 429) break;
      await new Promise((ok) => setTimeout(ok, 5000 * (n + 1))); }
    if (!r.ok) { problems.push(`${s.id}: no ${format} (${r.status} ${(await r.text()).slice(0, 120)})`); return; }
    const f = join(dir, `${s.id}.${format}`); writeFileSync(f, Buffer.from(await r.arrayBuffer())); return f;
  };
  try {
    for (const s of scopes) {
      const given = measures.filter((m) => answers.has(`${s.id}|${m}`)), few = HEADLINE[s.campaign].filter((m) => given.includes(m)), at = (list, c) => `${s.id}|${list[Number(c.slice(2))]}`;
      for (let i = 0; i < given.length; i += 40) { // a report holds at most 40 parts
        const part = given.slice(i, i + 40), book = await make(s, "xlsx", part); if (!book) continue;
        for (const [c, { value: v, name }] of Object.entries(JSON.parse((await run(PY, [join(import.meta.dirname, "office.py"), book])).stdout))) {
          const key = at(part, c), p = typeof v === "string" ? printed(v) ?? { value: null, text: v } : { value: v }; out.Excel.set(key, p); if (name) names.set(key.split("|")[1], name); }
      }
      const pdf = await make(s, "pdf", few), word = await make(s, "docx", few), page1 = pdf ? (await run("pdftotext", ["-layout", pdf, "-"])).stdout : "";
      if (pdf && !s.cycle) { const said = /Data up to [^\n|]+?(?=\s*$|\s{2,})/m.exec(page1)?.[0], d = (await ask({ d: { kind: "data_up_to", filters: filters(s) } })).d; times.push({ scope: s.id, place: "PDF", says: said ?? null, right: d.ok ? dataUpTo(d.data, zoneOf(s.campaign)) : null }); }
      if (pdf) for (const [c, t] of fromCards(page1.split("\n"))) { const p = printed(t); if (p) out.PDF.set(at(few, c), p); }
      if (word) for (const [c, t] of Object.entries(JSON.parse((await run(PY, [join(import.meta.dirname, "office.py"), word])).stdout))) { const p = printed(t); if (p) out.Word.set(at(few, c), p); }
      for (const [k, m, n] of [["Excel", out.Excel, given], ["PDF", out.PDF, few], ["Word", out.Word, few]]) { const lost = n.filter((q) => !m.has(`${s.id}|${q}`) && answers.get(`${s.id}|${q}`).value !== null); if (lost.length) problems.push(`${s.id}: ${lost.length} figures not found in ${k}: ${lost.slice(0, 4).join(", ")}`); }
    }
  } finally { x.close(); rmSync(dir, { recursive: true, force: true }); }
  return { out, problems, times, names: [{ name: "Excel", names }] };
}
