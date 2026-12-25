// The app stays in a frame only under our own /feedback/; every other frame is left, as before.
import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import { test } from "node:test"; import { inFeedback } from "../src/frame/layer.ts";
const O = "https://reports.example", framed = (origin, pathname) => { const top = { location: { origin, pathname } }, w = { location: { origin: O }, parent: top, top }; w.self = w; return w; };
test("under /feedback/ of the same origin it's drawn in the frame", () => { assert.equal(inFeedback(framed(O, "/feedback/")), true); assert.equal(inFeedback(framed(O, "/feedback/view")), true); });
test("in every other frame the window follows", () => {
  for (const [o, p] of [[O, "/"], [O, "/one/"], [O, "/feedback"], [O, "/feedbacks/"], [O, "/one/feedback/"], ["https://other.example", "/feedback/"], ["http://reports.example", "/feedback/"]]) assert.equal(inFeedback(framed(o, p)), false, o + p);
  const deep = framed(O, "/feedback/"); deep.parent = { location: { origin: O, pathname: "/x" } }; assert.equal(inFeedback(deep), false, "a frame in between");
  const shut = { location: { origin: O }, get top() { return { get location() { throw new Error("SecurityError"); } }; } }; shut.self = shut; shut.parent = shut.top; assert.equal(inFeedback(shut), false, "an address nobody may read");
  const alone = { location: { origin: O, pathname: "/feedback/" } }; alone.self = alone.top = alone.parent = alone; assert.equal(inFeedback(alone), false, "no frame at all");
});
test("the start of the app asks this rule, and otherwise leaves the frame", () => assert.match(readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8"), /if \(self !== top && !inFeedback\(window\)\) \{ try \{ top!\.location\.href = location\.href;/));
