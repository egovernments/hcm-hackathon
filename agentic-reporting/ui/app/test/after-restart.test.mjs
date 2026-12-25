// After a restart somebody may go through the sign-in once. They land where they were, and nothing typed is lost without a word.
import test from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs";
import { dropTyped, keepTyped, typedBy } from "../src/chat/typed.ts";
const store = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; }, src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
test("a half-typed question comes back for the same person, with the panel as it was", () => {
  const s = store(); keepTyped("HCMDEMO:1", "Which ward", true, s); assert.deepEqual(typedBy("HCMDEMO:1", s), { text: "Which ward", open: true });
  keepTyped("HCMDEMO:1", "Which ward", false, s); assert.equal(typedBy("HCMDEMO:1", s).open, false);
});
test("sent, emptied or signed out: nothing is kept", () => {
  const s = store(); keepTyped("a", "x", true, s); keepTyped("a", "  ", true, s); assert.equal(s.m.size, 0); keepTyped("a", "x", true, s); dropTyped(s); assert.equal(typedBy("a", s), null);
});
test("somebody else never gets it, and it is gone", () => { const s = store(); keepTyped("a", "x", true, s); assert.equal(typedBy("b", s), null); assert.equal(s.m.size, 0); });
test("a broken or missing memory is no fault", () => {
  const s = store(); s.setItem("cr.chat.typed", "{"); assert.equal(typedBy("a", s), null); assert.equal(typedBy("a", null), null); keepTyped("a", "x", true, null);
  keepTyped("a", "x", true, { ...s, setItem() { throw new Error("full"); } });
});
test("Report setup's changes count as work, so the page is covered and not left", () => assert.match(src("setup/net.ts"), /setAtWork\(\(\) => unsaved\.current\)/));
test("a follow-up question is not sent again without what was said before", () => assert.match(src("chat/talk.ts"), /if \(before\.length\) \{ turns\.value = before; forgotten\.value = true; draftText\.value = message; return; \} await go\(\);/));
test("a conversation the assistant no longer has is said in both languages", () => { assert.equal(src("chat/strings.ts").match(/^ {2}forgotten: "/gm).length, 2); assert.match(src("chat/Panel.tsx"), /forgotten\.value && <p className="ch-notice" role="status">/); });
