// Which of five kinds a call belongs to, for the report by call. Sorting only: who hears about a child's health is decided by the health rule, not here.
import { SYMPTOM } from "./check.mjs";
import { ILL, ILL_HINDI, YES, words } from "./standin.mjs";

const NAMES = "medicines?|drugs?|spaq|doses?|tablets|pills|stocks?|médicaments?|comprimés?|dawai?|दवा|दवाई", MEDICINE = words(NAMES);
const SHORT = words(`not enough|running out|running low|shortage|short of|pas assez|manque\\p{L}*|(?:no|any) (?:[\\p{L}\\p{N}]+ ){0,2}(?:${NAMES})(?: [\\p{L}\\p{N}]+){0,2} left|(?<!not |n['’]t |no )need (?:(?:some|a lot) )?more`), ENOUGH = words("not (?:finished|empty|out)|isn['’]t (?:finished|empty)|no shortage|(?<!not )enough|arrived|received|solved|resolved|arrivée?s?|reçue?s?|résolu|(?:aa|mil) gay[ai]|(?:आ|मिल) (?:गई|गया)");
/** Clear without the name of a medicine, as long as nothing says that it is about something else. */
const GONE = words("nothing left|(?:ran|run) out(?! of)");
const REFUSAL = words("refus\\p{L}*|reject\\p{L}*|(?:says?|said) no(?! (?:one|network|signal|internet|phones?|data|spaq|medicines?))|(?:do|does)(?:n['’]t| not) want|(?:send|sends|sent|turn|turns|turned) (?:us|me|them|the teams?) away|ne veulent pas|disent non|mana (?:kar\\p{L}*)|मना");
const DATA = words("phones?|mobiles?|app|sync\\p{L}*|network|internet|signal|batter(?:y|ies)|charger|devices?|log ?in|password|upload\\p{L}*|data|téléphones?|réseau|batterie|données|फ़ोन|फोन|नेटवर्क");

/** said (optional): { health, shortage }, the answers the log already holds from the judge questions. They come before the words, except that a sign of illness always counts.
 *  -> "health" | "shortage" | "refusal" | "data" | "other". What isn't clear is "other": a person reads it. */
export function kindOfCall(text, { health, shortage } = {}) {
  const t = String(text ?? "");
  if (health === "yes" || health === "unsure" || SYMPTOM.test(t) || ILL.test(t) || ILL_HINDI.test(t)) return "health";
  if (shortage === "yes") return "shortage";
  if (shortage === undefined || shortage === "failed") if (!ENOUGH.test(t) && ((MEDICINE.test(t) && (YES.test(t) || SHORT.test(t))) || (GONE.test(t) && !DATA.test(t)))) return "shortage";
  if (REFUSAL.test(t)) return "refusal";
  return DATA.test(t) && !MEDICINE.test(t) ? "data" : "other";
}
