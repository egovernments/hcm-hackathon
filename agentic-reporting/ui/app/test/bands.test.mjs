// Low is under 70%, High starts at 95%, on every screen: node --test test/bands.test.mjs
import { test } from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import { stripTypeScriptTypes } from "node:module";
import { band as inReports } from "../src/read/facts.mjs";
// src/lib.ts needs the whole app to load, so its band() is taken out and run on its own.
const text = readFileSync(new URL("../src/lib.ts", import.meta.url), "utf8"), [, line] = /^export const HIGH_LINE = ([\d.]+);/m.exec(text), [own] = /^export function band\([\s\S]*?^}/m.exec(text);
const inApp = new Function(`${stripTypeScriptTypes(own.replace("export ", ""))}; return band;`)();
for (const [share, want] of [[.699, "LOW"], [.7, "MODERATE"], [.949, "MODERATE"], [.95, "HIGH"]]) test(`${(share * 100).toFixed(1)}% is ${want}`, () => { assert.equal(inReports(share), want); assert.equal(inApp(share, 100, Number(line)), want); });
