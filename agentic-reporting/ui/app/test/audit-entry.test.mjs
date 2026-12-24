// "Where is the audit?": the account menu leads there for everybody signed in, and the page leads back into the app.
import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import test from "node:test";
const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
test("everybody signed in finds the audit in the account menu, except the administrator", () => {
  const menu = /\{signedIn\.value \? <div className="signed">[\s\S]*?<\/div><\/div> :/.exec(read("../src/Shell.tsx"))?.[0] ?? ""; assert.match(menu, /\{!admin && <a className="pop-link" href="\/audit\.html">\{t\.audit\}<\/a>\}/, "the access rules give the administrator no list, so no way into a dead end");
  assert.deepEqual([...read("../src/guide/strings.ts").matchAll(/ audit: "([^"]+)"/g)].map((m) => m[1].split(/ ?:/)[0]), ["Audit", "Audit"], "both languages, the page's own name first");
});
test("the audit page leads back into the app", () => { const page = read("../../../services/share/audit/audit.html"); for (const to of ["home", "reports"]) assert.ok(page.includes(`href="/#/${to}"`), to); });
