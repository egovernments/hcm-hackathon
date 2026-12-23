// Fixed word lists for what must not depend on a model. They can start a rule, never stop one.
import { join } from "node:path";
import { freeText } from "../core/event.mjs";
import { readYaml } from "./yaml.mjs";

/** Small letters, without accents and without the dot under Hindi letters, which many people leave out. */
const plain = (t) => t.normalize("NFKD").replace(/[\u0300-\u036f\u093c\p{Cf}]/gu, "").toLowerCase();
const one = (w) => plain(w).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[^\\p{L}\\p{M}\\p{N}]+").replaceAll("*", "[\\p{L}\\p{M}]*");
const read = (file) => { const { data, hash } = readYaml(join(import.meta.dirname, file)); return { hash, test: new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${Object.values(data).flat().map(one).join("|")})(?![\\p{L}\\p{M}])`, "u") }; };
const LISTS = { health: read("health-words.yaml") };

export const WORD_LISTS = Object.keys(LISTS);
/** Does what somebody wrote in this event hold a word of the list? */
export const hasWord = (list, event) => LISTS[list].test.test(plain(freeText(event) ?? ""));
