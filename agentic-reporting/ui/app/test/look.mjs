// Screenshots of any routes: node test/look.mjs "<person>" "<widths>" "<hash,hash>" [theme] [lang]
import { place } from "./where.mjs";
import { launch } from "./browser.mjs";
const [, , person = "district", widths = "1440,360", hashes = "home,ask,reports,data", theme = "digit", lang = "en"] = process.argv;
const APP = place("APP").replace(/\/$/, ""), out = process.env.OUT ?? "/tmp/hcm-app/", b = await launch();
await Promise.all(widths.split(",").map(async (w) => {
  const x = await b.newContext({ viewport: { width: +w, height: +w < 500 ? 800 : +w < 1000 ? 1180 : 900 }, hasTouch: +w < 1000 });
  await x.addInitScript(([p, t, l]) => { try { for (const [k, v] of [["person", p], ["look", t], ["lang", l]]) localStorage.getItem("cr." + k) ?? localStorage.setItem("cr." + k, JSON.stringify(v)); } catch {} }, [person, theme, lang]);
  for (const h of hashes.split(",")) {
    const p = await x.newPage(); p.on("console", (m) => m.type() === "error" && console.log(w, h, m.text())); p.on("pageerror", (e) => console.log(w, h, "PAGEERROR", e.message));
    await p.goto(`${APP}/#/` + h); await p.waitForLoadState("networkidle").catch(() => {}); await p.waitForTimeout(1500);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (over > 0) console.log(w, h, "OVERFLOW", over);
    await p.screenshot({ path: `${out}/${person}-${h.replace(/\W/g, "_")}-${w}${theme === "digit" ? "" : "-" + theme}${lang === "en" ? "" : "-" + lang}.png`, fullPage: !!process.env.FULL }); await p.close();
  }
}));
await b.close();
