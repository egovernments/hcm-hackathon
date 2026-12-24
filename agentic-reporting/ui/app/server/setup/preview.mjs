// The preview: the very file people get as pictures of its pages, or the page people open. And parts to add.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { catalogue, dated, No, pickedRange } from "./dates.mjs";
import { endOf, marks } from "./explain.mjs";
import { below } from "./places.mjs";
import { nameBeside } from "../onevalue.mjs";
import { still } from "./still.mjs";
import { placesOf } from "./words.mjs";
import { body, keyOf, rights, SELF, share, who } from "./base.mjs";
import { filled, nameOf, typesFor } from "./lists.mjs";
const run = promisify(execFile);

// ---- the preview: the very file people get, turned into pictures of its pages
const TMP = mkdtempSync(join(tmpdir(), "hack-console-")), files = new Map(), queue = [];
let busy = 0; const turn = async (f) => { if (busy >= 2) await new Promise((r) => queue.push(r)); busy++; try { return await f(); } finally { busy--; queue.shift()?.(); } };
process.on("exit", () => rmSync(TMP, { recursive: true, force: true })); for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(0));
const flat = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** A single count beside a target goes by another name in the file ("Treated" is "Treated, facilities with a target"), so its card is looked for under that name first. */
function renamed(s, spec) { const l = catalogue().measures, to = nameBeside(s, spec.sections, new Set(l.map((m) => m.key)), (k) => l.find((m) => m.key === k)?.label); return to ? [to] : []; }
/** Where the texts stand. A count that goes by the file's own name there has no title to type: `fixed` says which name. */
export function named(html, spec, at, other = renamed) {
  const texts = placesOf(html, spec, at), fixed = {};
  for (const s of spec.sections) { const [name] = at[s.id] ? other(s, spec) : []; if (name && placesOf(html, { sections: [{ id: s.id, show: s.show, title: name }] }, at)[`${s.id}.title`]) { fixed[s.id] = name; delete texts[`${s.id}.title`]; } }
  return { texts, fixed };
}
export async function preview(req) {
  const b = await body(req); if (!b.spec?.sections?.length) throw new No(422, "EMPTY", "There is nothing to show yet. Add a part."); const spec = dated(b.spec, b.spec.audience === "partner" ? null : pickedRange(b.dates));
  let gone = false; req.socket.once("close", () => { gone = true; });
  return turn(async () => {
    if (gone) throw new No(499, "GONE", "Not needed any more.");
    const t0 = Date.now(), slow = () => { const s = Math.round((Date.now() - t0) / 1000); if (s > 9) console.log(`preview: the file took ${s} s, ${spec.sections.length} parts`); };
    const pdf = await share(req, "/export", { method: "POST", body: { spec, format: "pdf" }, raw: true }).finally(slow), id = randomBytes(18).toString("base64url"), dir = join(TMP, id), file = join(dir, "r.pdf");
    await mkdir(dir, { mode: 0o700 }); await writeFile(file, pdf, { mode: 0o600 });
    const [info, text, boxes] = await Promise.all([run("pdfinfo", [file]), run("pdftotext", ["-layout", file, "-"], { maxBuffer: 2e7 }), run("pdftotext", ["-bbox-layout", file, "-"], { maxBuffer: 4e7 }).catch(() => ({ stdout: "" }))]), pages = Number(/Pages:\s+(\d+)/.exec(info.stdout)?.[1] ?? 1), size = /Page size:\s+([\d.]+) x ([\d.]+)/.exec(info.stdout);
    // Where each part starts: the page with its title as a heading of its own, not the line in the contents.
    const upTo = /Data up to ([^\n]*\d{4}[^\n]*?)\s*$/m.exec(text.stdout.split("\f")[0])?.[1] ?? null; // the file's own words, so the page can't say something else
    const lines = text.stdout.split("\f").map((p) => p.split("\n").filter((l) => !/(\. ){4}/.test(l)).map((l) => flat(l.replace(/^\s*\d+\.\s+/, "")))), where = {};
    for (const s of spec.sections) { const t = flat(s.title ?? ""); if (!t) continue; const i = lines.findIndex((l) => l.some((x) => x === t)), j = i < 0 ? lines.findIndex((l) => l.some((x) => x.includes(t))) : i; if (j >= 0) where[s.id] = j + 1; }
    files.set(id, { key: keyOf(req), dir, file, pages, all: null }); void pictures(files.get(id)).catch(() => {}); // the pages are wanted next, so they are begun now
    for (const [k, f] of files) { if (files.size <= 40) break; files.delete(k); rmSync(f.dir, { recursive: true, force: true }); }
    const at = marks(boxes.stdout, spec.sections.map((s) => ({ ...s, or: below(s, spec).map((x) => x.title), first: renamed(s, spec)[0] }))); return { id, pages, ratio: size ? Number(size[1]) / Number(size[2]) : 0.707, where, marks: at, end: endOf(boxes.stdout), ...named(boxes.stdout, spec, at), upTo, at: new Date().toISOString() };
  });
}
/** The same report as the page people open from their inbox: made by the reports app for this person, then without everything that sends, changes, asks or leads away (still.mjs). It is a draft there for an hour, in memory; nothing is saved. */
export async function pageView(req) {
  const b = await body(req), { me } = await share(req, "/me"); if (!b.spec?.sections?.length) throw new No(422, "EMPTY", "There is nothing to show yet. Add a part.");
  if (b.spec.audience === "partner" && !rights(me).partnerOnly) throw new No(409, "PDF_ONLY", "Partners get their own version. It can be shown here as a PDF only."); // the page would show what this person may see, not what partners get
  const spec = dated(b.spec, b.spec.audience === "partner" ? null : pickedRange(b.dates)), ask = (path, o) => fetch(SELF + path, { ...o, redirect: "manual", headers: { ...who(req), "x-app": "console" }, signal: AbortSignal.timeout(60_000) }), down = () => new No(502, "SERVICE_DOWN", "The reports app can't be reached just now. Try again in a minute, or look at the PDF.");
  const a = await ask("/r/draft", { method: "POST", body: new URLSearchParams({ spec: JSON.stringify(spec) }) }).catch(() => null), to = /\/r\/d_[0-9a-f]{8,40}$/.exec(a?.headers.get("location") ?? "")?.[0]; if (a?.status !== 303 || !to) throw down();
  const r = await ask(to).catch(() => null), html = r?.ok && /^text\/html/.test(r.headers.get("content-type") ?? "") ? await r.text().catch(() => null) : null; if (!html) throw down();
  return { html: still(html), at: new Date().toISOString() };
}
/** All pages in one go. As JPEG: twelve pages take 0.6 seconds, as PNG 3.8, and at this size nobody can tell them apart. */
const pictures = (f) => (f.all ??= turn(() => run("pdftoppm", ["-r", "130", "-jpeg", "-jpegopt", "quality=92", f.file, join(f.dir, "p")])).catch((e) => { f.all = null; throw e; }));
export async function previewPart(req, res, id, what) {
  const f = files.get(id); if (!f || f.key !== keyOf(req)) throw new No(404, "GONE", "This preview has gone. Change something or reload the page.");
  const n = Number(what); let buf;
  if (what === "file.pdf") buf = await readFile(f.file);
  else { if (!(n >= 1 && n <= f.pages)) throw new No(404, "GONE", "There is no such page.");
    await pictures(f); buf = await readFile(join(f.dir, `p-${String(n).padStart(String(f.pages).length, "0")}.jpg`)); }
  res.writeHead(200, { "content-type": what === "file.pdf" ? "application/pdf" : "image/jpeg", "cache-control": "private, max-age=600" }).end(buf);
}

/** Parts to add: those of the other official types, filled in for the same campaign and place. */
export async function parts(req, q) {
  const [{ me }, templates] = await Promise.all([share(req, "/me"), typesFor(req)]), t = templates.find((x) => nameOf(x) === q.get("from")); if (!t) throw new No(404, "NOT_FOUND", "There is no such report type for you.");
  const u = await share(req, `/templates/${encodeURIComponent(t.id)}/use`, { method: "POST", body: { values: filled(q.get("campaign") ?? "", me) } });
  return { parts: u.spec.sections };
}
