// A private copy of the data service, for a changed pack or policy. It never touches 8535, and answers only people of the real or trial sign-in, or demo roles.
//   node data-service/private.mjs make FOLDER                                 a copy of this code; change platform/access/policy.yaml in it as you like
//   node data-service/private.mjs run  FOLDER PORT PACK.yaml [HOST] [DATABASE]    runs it until you stop it (Ctrl+C). HOST is 127.0.0.1, and nothing else
// PACK.yaml stays where it is: its boards folder must lie beside it. DATABASE is `reporting`, or your own in the same ClickHouse.
import { cpSync, existsSync, mkdirSync, readdirSync, statSync, symlinkSync } from "node:fs"; import { join, resolve } from "node:path"; import { spawn } from "node:child_process";
const [cmd, folder, port, pack, host = "127.0.0.1", database = "reporting"] = process.argv.slice(2), HERE = join(import.meta.dirname, ".."), UC = join(HERE, "../.."), bad = (t) => { console.error(t); process.exit(2); };
if (!folder || !["make", "run"].includes(cmd)) bad("node data-service/private.mjs make FOLDER | run FOLDER PORT PACK.yaml [HOST] [DATABASE]");
const TOP = resolve(folder), AT = join(TOP, "platform/access");
if (cmd === "make") {
  if (existsSync(TOP)) bad(`${TOP} exists already. Take a new name.`); mkdirSync(AT, { recursive: true, mode: 0o700 });
  for (const f of ["lib", "data-service", "policy.yaml", "policy.schema.json", "package.json"]) cpSync(join(HERE, f), join(AT, f), { recursive: true });
  for (const [to, from] of [["app", "app"], ["lenspack", "lenspack"], ["platform/identity", "platform/identity"], ["platform/access/node_modules", "platform/access/node_modules"]]) symlinkSync(join(UC, from), join(TOP, to));
  console.log(`Made: ${TOP}\nIts policy: ${join(AT, "policy.yaml")}`);
} else {
  if (!existsSync(join(AT, "data-service/server.mjs"))) bad("First: make"); if (!/^\d{4,5}$/.test(port ?? "") || (+port >= 8500 && +port < 8600)) bad("Take a port outside 8500 to 8599: those are the live services."); if (!pack || !existsSync(pack) || !readdirSync(join(resolve(pack), "..")).includes("boards")) bad("The pack isn't there, or has no boards folder beside it.");
  if (host !== "127.0.0.1") bad("HOST is 127.0.0.1, and nothing else.");
  const people = join(UC, "platform/access/state/people.json"); if (Date.now() - statSync(people).mtimeMs > 6e5) console.error("The list of people is over ten minutes old, so scheduled work is refused.");
  const c = spawn(process.execPath, ["data-service/server.mjs"], { cwd: AT, stdio: "inherit", env: { ...process.env, PORT: port, HOST: host, HCM_PACK_FILE: resolve(pack), PEOPLE_FILE: people, STATE_DIR: join(TOP, `state-${port}`), OPENED_DIR: join(TOP, "opened"), HCM_DATABASE: database, HCM_SERVING: "serving_try" } });
  for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => c.kill("SIGTERM")); c.on("exit", (x) => process.exit(x ?? 0));
}
