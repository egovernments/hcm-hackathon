import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makeApp } from "./app.mjs";
const here = fileURLToPath(new URL(".", import.meta.url));
mkdirSync(`${here}state`, { recursive: true });
const app = await makeApp({ dbPath: process.env.SHARE_DB ?? `${here}state/share.db`, cataloguePath: `${here}../../app/catalogue/catalogue.json` });
const stop = await app.start();
console.log("share service on port", process.env.PORT ?? 8515);
for (const s of ["SIGTERM", "SIGINT"]) process.once(s, () => { stop(); setTimeout(() => process.exit(0), 200); });
