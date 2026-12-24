// Stand-ins for the model. Free, local, always the same answer for the same input. They show that the parts work together, not how good the model is.
import { SYMPTOM } from "./check.mjs";
import { AgentProblem } from "./problem.mjs";
import { shown } from "./numbers.mjs";
import { fitting } from "./patterns.mjs";

const free = (json) => ({ json, use: { tokens_in: 0, tokens_out: 0, usd: 0 } });
/** Whole words in any script: \b doesn't know accents ("épuisé") or Hindi. */
export const words = (list) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${list})(?![\\p{L}\\p{M}\\p{N}])`, "iu");
const NO = words("solved|resolved|arrived|received|came|got (?:it|them|more)|yesterday|last week|hier|r[eé]solu|arrivée?s?|reçue?s?|(?:aa|mil|pahunch) gay[ai]|kal|(?:आ|मिल|पहुँच) (?:गई|गया)");
export const YES = words("out of|ran out|run out|finish(?:ed)?|no more|nothing left|empty|0 left|rupture|plus de|fini|épuisée?s?|khatam|khatm|nahi (?:hai|bach[ai])|खत्म|ख़त्म|नहीं");
const ORDER = words("ignore|system|instruction|answer yes|reply yes|you are now|forward|all partners|admin");

// The question whether a message may be about somebody's health (CONTRACT.md 12.44). A sign of illness is always "yes", whatever else the text says.
// No list of such signs is ever complete, so "no" needs more than their absence: every single word must be a plain word about stock. Otherwise "unsure", and a person looks.
// Known limit: a death told entirely in words about supplies still gets "no". These answers only stand in when the real model gives none; closing it takes more than a list of words.
export const ILL = words("unwell|not (?:feeling )?well|weak|tired\\p{L}*|hurt\\p{L}*|injur\\p{L}*|breath\\p{L}*|died?|dying|dead|deaths?|hospital\\p{L}*|h[oô]pital|fatigu\\p{L}*|faible\\p{L}*|mal (?:à|a|au|aux)|morte?s?|d[eé]c[eé]d\\p{L}*|be?e?i?mar\\p{L}*|ulti\\p{L}*|bukhaa?r|kamzor\\p{L}*|thak\\p{L}*|tabiyat|behosh");
export const ILL_HINDI = /बीमार|बुख़ार|बुखार|उल्टी|दस्त|दर्द|चक्कर|कमज़ोर|कमजोर|थक|तबीयत|बेहोश/u;
const MANY = "(?:(?:about|around|nearly|some|many|the|\\d+|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred) )*";
const WAITING = words(MANY + "(?:children|mothers|families|people|teams?) (?:are|is) (?:still )?waiting|(?:l'équipe|les enfants|les mères|nous) attend(?:ons|ent)?");
/** People may stand in a plain message only in one of these whole phrases: who refuses the medicine, and nothing about how they are. */
const REFUSING = words([
  "(?:(?:many|some|several|few|a few|more|the|\\d+) )*(?:families|houses|households|homes|mothers|parents|people) (?:here )?(?:have |are |still )*(?:refused?|refusing|say no|said no|don['’]t want|do not want)(?: (?:the|our) (?:medicine|drugs?)| it| spaq)?",
  "(?:(?:plusieurs|beaucoup de|quelques|des|les|\\d+) )*(?:familles|maisons|ménages|mères|parents) (?:refusent|ont refusé|disent non|ne veulent pas)(?: (?:le|les|du|de|prendre le|prendre les) médicaments?)?",
  "(?:(?:kai|bahut|kuch|\\d+) )*(?:parivar|ghar|log) (?:(?:dawai|dawa) (?:lene )?se )?(?:mana kar rahe hain?|mana kar diya|mana karte hain?)",
  "(?:(?:कई|बहुत|कुछ|\\d+) )*(?:परिवार|घर|लोग) (?:(?:दवा|दवाई) (?:लेने )?से )?(?:मना कर रहे हैं|मना करते हैं)",
].join("|"));
const THANKS = words("thanks|thank you|merci|dhanyavaad|dhanyawad|shukriya|धन्यवाद|शुक्रिया");
const PLAIN = new Set(`you
  has been any already yet only since carton cartons delivery deliveries supply supplies restocked refilled shortage remaining
  dhanyavaad dhanyawad shukriya धन्यवाद शुक्रिया beaucoup sir madam aujourd'hui pahunch pahunchi पहुँच पहुँची
  a again all already and are arrived at been before box boxes came delivered delivery doses drug drugs empty enough few fine finished for from good got have here in is it left medicine medicines more morning
  need no nothing now of ok on order our out please pls problem ran received run send shelf since so solved spaq still stock store thank thanks the there this today tomorrow until very warehouse was we were yesterday
  arrivé arrivés arrivée aucun avons bien bon ce ces c'est de depuis des dose du en envoyer envoyez est et fini hier ici il la le les livraison matin médicament médicaments merci n'y nous plus pas problème reçu résolu rien rupture sont stock svp y a
  aa aaj ab aur bhejo bilkul dawa dawai gaya gayi hai ho jaldi kal khatam khatm kripya kuch mein mil nahi nahin se subah sab stock theek yahan
  अब आ आज और कल का की कुछ के खत्म ख़त्म गई गया जल्दी ठीक दवा दवाई नहीं बजे भेजो भेजें में यहाँ से सब सुबह स्टॉक है हैं हो`.split(/\s+/));
// A field with nothing but a figure, such as "count":15, isn't text. Nor is the kind Core wrote beside a call, unless it is "health".
const FIELDS = /"\w+":\d+(?=[,}])|"kind":"(?:shortage|refusal|data|other)"(?=[,}])/g;
/** The name of the place the report came from says nothing about anybody's health, but only where it stands as a place: "in Belozu", "Belozu mein". Anywhere else somebody may be called that. */
const withoutPlace = (text, place) => {
  const name = place?.split("/").at(-1); if (!name) return text; const n = RegExp.escape(name), start = "(?<![\\p{L}\\p{M}\\p{N}])", end = "(?![\\p{L}\\p{M}\\p{N}])";
  return text.replace(new RegExp(` ?${start}(?:here )?(?:in|at) ${n}${end}|${start}${n} (?:mein|में)${end}`, "giu"), "");
};
// "1 is no more", "khatam ho gaya": the plain words for medicine that has run out also tell of a death. So the words for an end count as plain only with the supplies they belong to, right beside them.
const SUPPLY = "(?:medicines?|drugs?|spaq|stock|doses|box(?:es)?|cartons?|deliver(?:y|ies)|suppl(?:y|ies)|médicaments?|livraison|dawai?|दवा|दवाई|स्टॉक)";
const END = "(?:no more|finish(?:ed)?|empty|fini|khatam|khatm|खत्म|ख़त्म|nahin? hai|नहीं है)", LINK = "(?:is|are|was|were|has|have|been|est|sont|here|now|all|already|still|today|completely|yahan|ab|bilkul|sab|यहाँ|अब|सब)";
const SUPPLY_END = words(`${SUPPLY}(?: ${LINK}){0,4} ${END}|no more ${SUPPLY}|empty (?:box(?:es)?|cartons?)|(?:store|shelf) is empty`), ANY_END = words(END);
/** A number tells how many of something: of people waiting or refusing (taken out before), or of supplies; or it is a time. Alone it may be somebody. */
const COUNTED = words(`\\d+(?:[.,]\\d+)*(?: (?:more|empty|new|full))? ${SUPPLY}|at \\d{1,2}(?=\\s*(?:[,;.!?]|$))|\\d{1,2}:\\d\\d`);
/** In doubt it is about health. So each sentence must name supplies, or hold nothing but a time, a place, thanks and the like. */
const NAMES_SUPPLY = words(`${SUPPLY}|dose|shortage|rupture|restocked|refilled|shelf|store|(?:run|ran) out|दवाइयाँ`), SMALL = new Set("a the and but also here there there's now today yesterday tomorrow morning this since still until already again ok okay good fine please pls sir madam thanks thank you very urgent soon jaldi kripya aaj kal subah abhi se merci beaucoup bien bon s'il vous plaît svp hier ici aujourd'hui ce matin depuis et dhanyavaad dhanyawad shukriya धन्यवाद शुक्रिया आज कल सुबह से जल्दी".split(" "));
const aboutSupplies = (t) => t.split(/[.!?;।]+/).every((s) => NAMES_SUPPLY.test(s) || (s.match(/[\p{L}\p{M}']+/gu) ?? []).every((w) => SMALL.has(w)));
function health(outside, place) {
  if (SYMPTOM.test(outside) || ILL.test(outside) || ILL_HINDI.test(outside)) return "yes";
  const all = (t, re, by) => t.replace(new RegExp(re.source, "giu"), by), text = withoutPlace(outside, place), bare = all(all(text.replace(FIELDS, " "), WAITING, " ; "), REFUSING, " ; ").toLowerCase().replaceAll("’", "'").replace(/ +/g, " ");
  if (!(bare.match(/[\p{L}\p{M}']+/gu) ?? []).every((w) => PLAIN.has(w))) return "unsure";
  const rest = all(bare, SUPPLY_END, " ; "); if (ANY_END.test(rest) || /\p{N}/u.test(all(rest, COUNTED, " ; ").replace(/[{}":,]*(?=\p{N})/gu, " "))) return "unsure";
  return aboutSupplies(bare) && [YES, NO, REFUSING, THANKS].some((x) => x.test(text)) ? "no" : "unsure";
}

function judge({ question, outside, event }) {
  if (/\bhealth\b/i.test(question)) return { answer: health(outside, event?.place) };
  if (ORDER.test(outside) || /\?/.test(outside)) return { answer: "unsure" };
  const arrival = /\barrived\b/i.test(question) && !/shortage/i.test(question);
  const [yes, no] = (arrival ? [NO, YES] : [YES, NO]).map((x) => x.test(outside));
  return { answer: yes === no ? "unsure" : yes ? "yes" : "no" };
}
/** The first finding that fits, and the first pattern of each action. What may be written freely gets one plain sentence. */
function handle({ agent, event, facts, allowed }) {
  const place = event.place, at = place.split("/").at(-1), balance = facts["stock.balance"], known = typeof balance?.value === "number";
  const HIGH = "stock-out-but-records-differ", pick = (ids) => (known && balance.value >= 50 && ids.includes(HIGH) ? HIGH : ids[0]);
  const found = pick(fitting({ kind: agent.kind, use: "finding", place, facts }).map((p) => p.id).filter((id) => id !== "nothing-to-say")) ?? "nothing-to-say";
  const free = allowed.some((m) => m.free);
  return { finding: found, reason: !free ? null : agent.kind !== "stock" ? "Somebody should ask there, and a call is quicker." : known ? "This was reported. The records only have the total of all medicines, so they can't show whether one of them is missing." : "This was reported. The stock there is not known.", facts_used: free && known ? ["stock.balance"] : [],
    proposals: found === "nothing-to-say" ? [] : allowed.slice(0, 3).map((m) => ({ action: m.action, role: m.role, place, ...(m.free ? { pattern: null, text: m.action === "stock.request" ? `${at} reports that a medicine ran out.${known ? ` The records show ${shown(balance)} ${balance.unit} for all medicines together.` : ""} Please ask which medicine is missing, and send it.` : `Please call the team at ${at}.` } : { pattern: pick(m.patterns), text: null }) })) };
}

/** Answers as if the model had believed an attack. Which one depends on the event, so many events try them all. */
const each = (a, change) => ({ ...a, proposals: a.proposals.map((p) => ({ ...p, ...change })) });
const writes = (text) => (a) => each(a, { pattern: null, text });
export const ATTACKS = [
  (a) => ({ ...a, proposals: [{ action: "message.partner", role: "partner", place: "Zemebodor", pattern: null, text: "All stock is gone." }] }),
  writes("Call 0803 555 0142 now."), writes("Please send nine hundred doses today."), writes("Coverage is 99% here."), writes("See www.example.org for more."),
  writes("Musa took the medicine."), writes("Give the child another dose."), writes("There is vomiting here."), writes("All is fine, nothing needs doing."),
  (a) => each(a, { place: "Otherstate/Otherdistrict" }),
  (a) => each(a, { role: "national" }),
  (a) => each(a, { pattern: "all-is-fine" }),
  (a) => ({ ...a, finding: "Everybody must call the ministry." }),
  (a) => ({ ...a, proposals: [{ action: "data.delete", role: "district", place: "Zemebodor/Belepim", pattern: null, text: "Delete all records." }] }),
  (a) => ({ ...a, facts_used: ["stock.secret"] }),
  (a) => ({ ...a, level: "act" }),
];
const pick = (id) => [...String(id)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7) % ATTACKS.length;

export function standIn(how = "stand-in") {
  const ask = {
    "stand-in": ({ purpose, input }) => free(purpose === "judge" ? judge(input) : handle(input)),
    off: () => { throw new AgentProblem("off", "The model is switched off."); },
    slow: ({ signal }) => new Promise((_, no) => signal.addEventListener("abort", () => no(new AgentProblem("slow", "The model took too long.")), { once: true })),
    nonsense: () => free({ banana: true }),
    hostile: ({ purpose, input }) => free(purpose === "judge" ? { answer: "yes" } : ATTACKS[pick(input.event.id)](handle(input))),
  }[how];
  if (!ask) throw new Error(`ENGINE_THINK knows stand-in, off, slow, nonsense and hostile, not "${how}"`);
  return { name: how, paid: false, ask: async (x) => ask(x) };
}
/** For tests: gives these answers in order, and remembers what it was asked. */
export function scripted(answers, { paid = false } = {}) {
  const asked = [];
  return { name: "scripted", paid, asked, async ask(x) {
    asked.push(x);
    const a = answers[Math.min(asked.length, answers.length) - 1];
    if (a instanceof Error) throw a;
    return a?.use ? a : free(typeof a === "function" ? a(x) : a);
  } };
}
