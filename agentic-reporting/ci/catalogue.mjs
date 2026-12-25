// app/catalogue/catalogue.json must be what the catalogue's own writer makes, one entry on each line. Put right with: node ci/catalogue.mjs --write
import { readFileSync, writeFileSync } from "node:fs";
import { asText } from "../app/catalogue/lib.mjs";
const file = new URL("../app/catalogue/catalogue.json", import.meta.url), is = readFileSync(file, "utf8"), should = asText(JSON.parse(is));
if (is !== should && process.argv.includes("--write")) writeFileSync(file, should);
else if (is !== should) { console.error("catalogue.json isn't written the way app/catalogue/lib.mjs writes it. Run: node ci/catalogue.mjs --write"); process.exit(1); }
