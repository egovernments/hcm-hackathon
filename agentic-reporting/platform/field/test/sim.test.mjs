import { test } from "node:test";
import { CHECKS } from "./checks.mjs";
import { load } from "./load.mjs";
const sim = await load();
for (const [name, check] of Object.entries(CHECKS)) test(name, () => check(sim));
