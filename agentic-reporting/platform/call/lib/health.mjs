// Is a report about somebody's health? Then its words stay where they are: the desk says that there is such a report, not what it says, and the model doesn't get them.
/** The illness words of engine/agents/check.mjs, which this page's release doesn't carry; a test compares the two. */
export const ILL = /(?<!\p{L})(vomi\p{L}*|nause\p{L}*|rash\p{L}*|fever\p{L}*|diarrh\p{L}*|dizz\p{L}*|itch\p{L}*|swell\p{L}*|swollen|headache\p{L}*|pain\p{L}*|ache\p{L}*|cough\p{L}*|convuls\p{L}*|seizure\p{L}*|faint\p{L}*|unconscious\p{L}*|bleed\p{L}*|blood\p{L}*|weakness|drows\p{L}*|sleepy|sick\p{L}*|ill|illness|infection\p{L}*|hives|fi[eè]vre\p{L}*|douleur\p{L}*|toux|malade\p{L}*|bouton\p{L}*|ulti|bukhar|dast|dard|chakkar)(?!\p{L})/iu;
const BADLY = /(?<!\p{L})(?:wak(?:e|es|ing)|breath\p{L}*|chok\p{L}*|collaps\p{L}*|shak(?:es|ing)|fits?|dying|dead|died|dies|death|injur\p{L}*|wound\p{L}*|allerg\p{L}*|poison\p{L}*|pregnan\p{L}*|hospital\p{L}*|side effects?)(?!\p{L})/iu;
/** By the engine's own marks (a side effect, a message it sent or held because of somebody's health, or one it couldn't tell), or by a word. In doubt it counts as one. */
export const aboutHealth = (events, text = "") => ILL.test(text) || BADLY.test(text) || events.some((e) => e.type === "side_effect.reported" || e.data?.health === true || Boolean(e.data?.urgent) || (e.type === "rule.skipped" && e.data?.why === "unclear"));

const PERSON = /(?<!\p{L})(?:child\p{L}*|kids?|bab(?:y|ies)|infants?|newborns?|girls?|boys?|sons?|daughters?|twins?|mothers?|fathers?|parents?|wom[ae]n|m[ae]n|persons?|patients?|somebody|someone|s?he|her|him|his|little ones?)(?!\p{L})/iu;
const PERSON_FINE = /\b(?:wait\w*|refus\w*|(?:do(?:es)?n['’]t|do not|does not|did(?:n['’]t| not)) want|not (?:yet )?(?:been )?(?:reached|treated|registered)|(?:were|was|been) (?:reached|treated|registered)|we (?:have )?(?:reached|treated|registered)|without (?:medicine|tablets|soap|water)|(?:has|have) no (?:medicine|tablets|soap|gloves|water))\b/i;
const MATTER = /\b(?:medicines?|tablets?|spaq|doses|boxes|stock|store|warehouse|suppl(?:y|ies)|gloves|soap|water|fridge|cool ?box|vehicle|car|truck|motorbike|fuel|phones?|network|battery|power|electricity|road|bridge|river|flood\w*|rain\w*|blocked|teams?|forms?|lists?|numbers|refus\w*|nobody|no one|delay\w*|late)\b/i;
/**
 * May somebody else's report be passed on in its words? Only if every part of it is about supplies, roads, teams, refusals or people waiting. Whatever isn't recognised as that stays out,
 * because no list of illnesses is ever complete: "A baby turned blue."
 */
export function harmless(events, text) {
  if (aboutHealth(events, text)) return false;
  const parts = String(text).split(/[.;:!?,\n]+|\b(?:and|but|because|so|while|since|after)\b/i).map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((p) => (PERSON.test(p) ? PERSON_FINE.test(p) : MATTER.test(p) || /^(?:(?:in|at|from|near)\s+)?(?:\p{Lu}[\p{L}'’-]*\s*){1,3}$/u.test(p) || /^(?:please|hello|we need help|(?:\w+\s+){0,2}still waiting)$/i.test(p)));
}
