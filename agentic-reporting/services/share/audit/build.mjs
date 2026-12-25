// Puts the reports app's own bar (ui/app/src/frame) around the Audit page, so there is one bar and no copy kept by hand.
//   node build.mjs          writes audit.html, audit.css, audit.js and audit-tabs.js beside this file
//   node build.mjs --check  says whether they are still what the sources give
import { readFileSync, writeFileSync } from "node:fs";
import { countInbox, headerHtml, lowHtml, whoHtml } from "../../../ui/app/src/frame/frame.mjs";
const at = (p) => new URL(p, import.meta.url), read = (p) => readFileSync(at(p), "utf8"), said = "Written by build.mjs from src/. Don't edit.";
const who = whoHtml({ role: "…", inner: '<a class="dg-btn dg-btn-small" href="/auth/logout">Sign out</a>' }), o = { at: "audit", dashboards: true };
export function make() {
  const body = read("src/page.html").replace('<form class="dg-filters"', () => read("src/tabs.html") + '<form class="dg-filters"').replace('<div><p class="dg-hint" id="count"', '<section role="tabpanel" aria-label="Actions" data-panel="actions" class="panel"><div><p class="dg-hint" id="count"').replace('<p class="dg-hint">This page only', () => "</section>\n" + read("src/panels.html") + '<p class="dg-hint">This page only').replace("</body>", '<script type="module" src="audit-tabs.js"></script></body>');
  return {
  "audit.html": body.replace("<!--top-->", () => headerHtml({ ...o, who, inbox: true })).replace("<!--low-->", () => lowHtml(o)).replace("<html", `<!-- ${said} -->\n<html`),
  "audit.css": `/* ${said} */\n${read("../../../ui/app/src/frame/frame.css")}\n${read("src/page.css")}${read("src/tabs.css")}`,
  "audit.js": `// ${said}\n${read("src/page.js").replace("/*frame*/", () => countInbox.toString())}\nexport { exact, stamp };\n`,
  "audit-tabs.js": `// ${said}\n${read("src/tabs.js")}`,
  };
}
export const made = make();
const same = Object.entries(made).every(([f, s]) => { try { return read(f) === s; } catch { return false; } });
if (process.argv[2] === "--check") { console.log(same ? "up to date" : "run build.mjs"); process.exitCode = same ? 0 : 1; }
else if (import.meta.main) { for (const [f, s] of Object.entries(made)) writeFileSync(at(f), s); console.log("written"); }
