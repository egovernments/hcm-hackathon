// "This page asks again by itself" stands only where the page really does. The preview, for example, waits for "Try Again".
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";
const app = join(import.meta.dirname, "../../app"), { build } = createRequire(join(app, "package.json"))("esbuild");
// Only the message is tested, so the part that signs in and asks (net.ts) stays out.
const alone = { name: "alone", setup: (b) => { b.onResolve({ filter: /net\.ts$/ }, () => ({ path: "net", namespace: "alone" })); b.onLoad({ filter: /.*/, namespace: "alone" }, () => ({ contents: "export const get = null;" })); } };
const made = await build({ entryPoints: [join(import.meta.dirname, "../src/bits.tsx")], plugins: [alone], write: false, bundle: true, format: "esm", platform: "node", jsx: "automatic", jsxImportSource: "preact", nodePaths: [join(app, "node_modules")] });
const { Problem } = await import(`data:text/javascript;base64,${Buffer.from(made.outputFiles[0].contents).toString("base64")}`);
const words = (x) => (Array.isArray(x) ? x.map(words).join(" ") : x && typeof x === "object" ? words(x.props?.children) : typeof x === "string" ? x : "");
const away = () => Object.assign(new Error("The data can't be reached just now."), { code: "SERVICE_DOWN", soon: true });

test("a service that is away: nothing is promised, and there is a button", () => {
  const said = words(Problem({ e: away(), again: () => {} }));
  assert.match(said, /can't be reached/); assert.match(said, /Try Again/); assert.doesNotMatch(said, /by itself/);
});
test("where the page does ask again, it says so", () => {
  assert.match(words(Problem({ e: Object.assign(away(), { asksAgain: true }), again: () => {} })), /This page asks again by itself/);
});
