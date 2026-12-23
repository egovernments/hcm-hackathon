// Everything side by side. The data service makes one file at a time, so parts that download share a queue there.
import { place } from "./where.mjs";
import { spawn } from "node:child_process";
for (const name of ["APP", "SHARE_AT", "MAIL_AT", "TRUTH"]) place(name);
const parts = [["role.mjs", "national", "Word", "state"], ["role.mjs", "state", "PowerPoint", "district"], ["role.mjs", "district", "Excel", "state"], ["role.mjs", "supervisor", "Word", "district"], ["role.mjs", "partner", "Excel", ""], ["role.mjs", "analyst", "Excel", "district"], ["saved.mjs"], ["library.mjs"], ["files.mjs"], ["phone.mjs"], ["claims.mjs"], ["dates.mjs"], ["drag.mjs"], ["onpage.mjs"], ["typed.mjs"], ["ops.test.mjs"], ["typed.test.mjs"], ["hand.test.mjs"], ["by-ai.mjs"], ["send.mjs"], ["reader.mjs"], ["claims.test.mjs"]].filter((x) => !process.argv[2] || x.join(" ").includes(process.argv[2]));
const t0 = Date.now(), dir = new URL(".", import.meta.url).pathname; let bad = 0;
const todo = [...parts], one = (a) => new Promise((done) => { let out = ""; const c = spawn(process.execPath, [dir + a[0], ...a.slice(1)]); c.stdout.on("data", (d) => out += d); c.stderr.on("data", (d) => out += d); c.on("close", (n) => { bad += n ? 1 : 0; console.log(process.argv.includes("-v") ? out : out.split("\n").filter((l) => /^(FAIL|==|       )|Error/.test(l)).join("\n")); done(); }); });
// Five at a time: the file service makes one file at a time and gives up on any that waits a minute.
await Promise.all([1, 2, 3, 4, 5].map(async () => { while (todo.length) await one(todo.shift()); }));
console.log(`${parts.length - bad} of ${parts.length} parts passed in ${((Date.now() - t0) / 1000).toFixed(0)} s`); process.exit(bad ? 1 : 0);
