// Words that every page says the same way: the app (Home, Ask, Data, the editor) and the reading pages. English is the report's own wording.
//   reasonName("CLOSED_HOUSEHOLD")  "House closed"     areaName("Zemebodor|Belepim")  "Belepim, Zemebodor"     areaName("*")  "All areas"
export const REASONS = { refused: "Refused", absent: "Away from home", house_closed: "House closed", no_stock: "Nothing left to give", ineligible: "Not eligible", referred: "Sent for care", migrated: "Moved away", failed: "Vomited or failed" };
export const REASONS_FR = { refused: "Refus", absent: "Absent du domicile", house_closed: "Maison fermée", no_stock: "Plus rien à donner", ineligible: "Non éligible", referred: "Orienté vers les soins", migrated: "A déménagé", failed: "Vomi ou échec" };
const DIED = { en: "Died", fr: "Décédé" };
/** How the data writes them: as codes, and as the words of its "outcome" list. */
const RAW = { refused: "refused", beneficiary_refused: "refused", absent: "absent", beneficiary_absent: "absent", closed_household: "house_closed", house_closed: "house_closed", stock_out: "no_stock", no_stock: "no_stock", ineligible: "ineligible", referred: "referred", beneficiary_referred: "referred", migrated: "migrated", beneficiary_migrated: "migrated", vomited: "failed", vomited_or_failed: "failed", administration_failed: "failed", died: "died", beneficiary_died: "died" };
/** The name of a reason, from its code or its raw word. Undefined for anything else. */
export function reasonName(raw, lang = "en") { const k = RAW[String(raw ?? "").trim().toLowerCase().replace(/ /g, "_")]; return k && (k === "died" ? DIED[lang === "fr" ? "fr" : "en"] : (lang === "fr" ? REASONS_FR : REASONS)[k]); }
/** A person's area as it stands under their role: the smallest place and the one around it. `code` is "*", or a path such as "Zemebodor|Belepim|Triavizu". */
export function areaName(code, lang = "en") { return !code || code === "*" ? (lang === "fr" ? "Toutes les zones" : "All areas") : String(code).split(/[|/]/).reverse().slice(0, 2).join(", "); }
