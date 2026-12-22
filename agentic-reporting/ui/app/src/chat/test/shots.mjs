// Pictures of the panel in every state. OUT=<folder> APP=<address> THEME=digit|ministry|night|field GLANG=en|fr node src/chat/test/shots.mjs [name filter]
import fs from "node:fs"; import { launch } from "../../../test/browser.mjs";
const APP = process.env.APP ?? "http://127.0.0.1:8594/", OUT = process.env.OUT ?? "/tmp/chat-shots", TH = process.env.THEME ?? "digit", L = process.env.GLANG ?? "en", only = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const b = await launch(), errs = [];
const page = async (w, h, who = process.env.WHO ?? "district") => { const x = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 800, deviceScaleFactor: w < 800 ? 2 : 1 }); await x.addInitScript(([t, l, p]) => { if (location.protocol === "about:" || sessionStorage.s) return; sessionStorage.s = 1; for (const [k, v] of [["look", t], ["lang", l], ["person", p]]) localStorage.setItem("cr." + k, JSON.stringify(v)); }, [TH, L, who]); const p = await x.newPage(); p.setDefaultTimeout(15000); p.on("console", (m) => m.type() === "error" && errs.push(m.text())); p.on("pageerror", (e) => errs.push(String(e))); return p; };
const say = async (p, m) => { await p.locator(".ch-box textarea").fill(m); await p.keyboard.press("Enter"); await p.waitForFunction(() => document.querySelector(".ch-log")?.getAttribute("aria-busy") === "false" && !document.querySelector(".ch-chart .skeleton")); await p.waitForTimeout(300); };
const open = async (p, hash) => { await p.goto(APP + hash); await p.locator(".ch-launch").click(); await p.waitForSelector(".ch-q, .ch-off h3"); };
const report = async (p) => { await p.goto(APP + "#/reports"); await p.locator(".card", { hasText: process.env.REPORT ?? "Final coverage against target" }).first().getByRole("button", { name: "Use this report" }).click(); await p.waitForSelector(".editor .sec"); await p.waitForFunction(() => !document.querySelector(".editor .skeleton, .editor .stale"), null, { timeout: 20000 }); };
const run = async (name, f) => { if (only && !name.includes(only)) return; try { const p = await f(); await p.screenshot({ path: `${OUT}/${name}-${TH}-${L}.png` }); await p.context().close(); } catch (e) { console.log("FAIL", name, String(e.message).split("\n")[0]); } };
const SIZES = process.env.SIZE ? [["s" + process.env.SIZE, +process.env.SIZE, 850]] : [["d", 1440, 900], ["p", 360, 740]];
for (const [k, w, h] of SIZES) await Promise.all([
  run(k + "-first", async () => { const p = await page(w, h); await open(p, "#/home"); return p; }),
  run(k + "-answer", async () => { const p = await page(w, h); await open(p, "#/ask"); await say(p, "Test: long"); return p; }),
  run(k + "-marks", async () => { const p = await page(w, h); await open(p, "#/reports"); await say(p, "Test: wrong number"); await p.locator(".ch-mark").first().click(); return p; }),
  run(k + "-proposal", async () => { const p = await page(w, h); await report(p); await p.locator(".ch-launch").click(); await p.waitForSelector(".ch-q"); await say(p, "Add refusals by ward to this report"); if (w >= 1240) await p.waitForSelector(".ch-ghost"); return p; }),
  run(k + "-onpage", async () => { const p = await page(w, h); await report(p); await p.locator(".ch-launch").click(); await p.waitForSelector(".ch-q"); await say(p, "Add refusals by ward and remove the map"); if (w < 1240) await p.locator(".ch-card .dg-btn-text").click(); await p.waitForSelector(".ch-ghost"); await p.waitForTimeout(1200); return p; }),
  run(k + "-confirm", async () => { const p = await page(w, h); await open(p, "#/data"); await say(p, "Email this to the state manager"); return p; }),
  run(k + "-failure", async () => { const p = await page(w, h); await open(p, "#/home"); await say(p, "Test: cut"); return p; }),
  run(k + "-reportfirst", async () => { const p = await page(w, h); await report(p); await p.locator(".editor .sec-title").first().click(); if (w < 800) await p.locator(".panel .drawer-x").click(); await p.locator(".ch-launch").click(); await p.waitForSelector(".ch-q"); return p; }),
]);
await b.close(); console.log(errs.length ? [...new Set(errs)].slice(0, 6).join("\n") : "no console errors");
