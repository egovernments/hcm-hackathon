// Signs in to v1 through the real sign-in pages and out again, with a picture of each page. node test/look.mjs [people]
import { launch } from "../../../ui/app/test/browser.mjs"; import { mkdirSync } from "node:fs"; import { identity } from "../lib/node/test/browser.mjs";
const APP = process.env.APP ?? process.env.APP_URL ?? "http://127.0.0.1:8518", OUT = new URL("../state/look/", import.meta.url).pathname; mkdirSync(OUT, { recursive: true });
const b = await launch(); let bad = 0;
for (const u of (process.argv[2] ?? "national,district").split(",")) {
  const x = await b.newContext({ viewport: { width: 1360, height: 900 } }), p = await x.newPage(), errors = []; p.setDefaultTimeout(60_000); p.on("response", (r) => { if (r.url().startsWith(process.env.IDENTITY_URL ?? "http://127.0.0.1:8520") && r.status() >= 400) errors.push(`${r.status()} ${r.url().split("?")[0]}`); });
  try {
    await p.goto(`${APP}/auth/login?tenant=HCMDEMO`); await p.locator("#kc-login").waitFor(); await p.screenshot({ path: `${OUT}${u}-1.png` });
    await p.fill("#username", u); await p.fill("#password", "wrong-on-purpose"); await p.click("#kc-login"); await p.locator("#kc-login").waitFor(); await p.screenshot({ path: `${OUT}${u}-2-wrong.png` });
    await p.fill("#username", u).catch(() => {}); await p.fill("#password", identity("password", "HCMDEMO", u)); await p.click("#kc-login"); await p.waitForURL((w) => w.href.startsWith(APP));
    const me = () => p.evaluate(async () => { const r = await fetch("/auth/me"); return { status: r.status, id: (await r.json().catch(() => null))?.person?.id }; }), a = await me(); await p.waitForTimeout(3000); await p.screenshot({ path: `${OUT}${u}-3.png` });
    await p.goto(`${APP}/auth/logout`); await p.waitForLoadState("networkidle").catch(() => {}); await p.screenshot({ path: `${OUT}${u}-4-out.png` }); await p.goto(APP); const z = await me();
    const ok = a.id === `HCMDEMO.${u}` && (z.status === 401 || z.id === undefined) && !errors.length; bad += !ok; console.log(ok ? "ok  " : "FAIL", u, JSON.stringify(a), "after signing out", z.id ?? "nobody", errors.join(" "));
  } catch (e) { bad++; console.log("FAIL", u, String(e.message).split("\n")[0], p.url().split("?")[0], errors.join(" ")); await p.screenshot({ path: `${OUT}${u}-fault.png` }).catch(() => {}); }
}
await b.close(); process.exit(bad ? 1 : 0);
