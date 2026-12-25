// Helper for spend.test.mjs: takes 0.10 USD as often as it can, and prints how often.
import { openSpend } from "../spend.mjs";
const s = openSpend(process.argv[2]);
let n = 0;
for (let i = 0; i < 40; i++) try { s.reserve("claude-sonnet-5-6", 0.09999); n++; } catch (e) { if (e.code !== "budget") throw e; }
s.close();
console.log(n);
