// What the desk says, and the little it has to understand: yes, no, and whether there were words at all. Pure functions.
export const SAY = {
  greeting: "Campaign desk. Please tell me what has happened, and where.",
  silent: "I can't hear you. Please tell me what has happened, and where.",
  sorry: "Sorry, please say that again.",
  again: "Sorry, I didn't understand. Please say it once more.",
  retell: "Sorry. Please say it again, all of it.",
  type: "Sorry, I still can't understand you. Please type it on your screen.",
  answer: "Is that right? Please say yes or no.",
  long: "I heard a long message. Please check it on your screen. Is that right?",
  onScreen: "Please check on your screen what I heard. Is that right?",
  deaf: "Sorry, I can't hear you any more. Please type it on your screen.",
  heard: (text) => text.length > 400 ? SAY.long : `I heard: ${text.trim().replace(/[.!?…]*$/, "")}. Is that right?`,
  meant: (heard, place) => `I heard: ${heard}. Did you mean ${place}?`,
  where: "Which place?",
  lead: "I heard:",
  thanks: "Thank you.",
  moment: "One moment.",
  passed: "Passed on. If there is more, say it now. Otherwise you can hang up.",
  passedNobody: "Your words are stored, but nobody will act on them now. Please tell your supervisor yourself.",
  notPassed: "This was not passed on. The campaign system can't take it now. Please tell your supervisor yourself.",
  open: "Campaign desk. How can I help?",
  danger: "If somebody is in danger, please get a health worker there now.",
  care: "If this is about somebody who is ill, please get a health worker.",
  more: "Is there anything else?",
  bye: "Goodbye.",
  noAnswers: "I can't answer questions right now. I can take a report.",
  tell: "Please tell me what has happened, and where.",
  unconfirmed: "I didn't hear a yes, so I'm passing it on as not confirmed.",
};
/** "Say that again", and nothing else. */
/** Takes the report back: "Actually, forget the medicine", "never mind". Only short sentences; in a long one it may belong to the report. */
export const takesBack = (text) => text.trim().split(/\s+/).length <= 7 && /^(?:(?:no|actually|please|wait|sorry|oh)[\s,.]+)*(?:forget|never ?mind|cancel|scrap)\b/i.test(text.trim());
export const wantsAgain = (text) => /^(?:sorry,? |please,? |can you |could you )*(?:repeat(?: (?:that|it|this))?|say (?:that|it|this) again|once more|again|pardon|what did you say|i (?:can't|cannot|can not|didn't|did not) hear you|(?:i |i'm |sorry )?(?:don't|do not|didn't|did not|haven't|have not|can't|cannot) (?:understand|understood|hear|get)(?: (?:that|it|this))?)(?:,? please)?[\s.!?]*$/i.test(text.trim().replace(/’/g, "'"));
/** Only a hello: somebody isn't sure that anybody is there. */
export const onlyHello = (text) => /^(?:(?:hello|hallo|hi|hey|anybody there|is anybody there|are you there)[\s,.!?]*)+$/i.test(text.trim());
export const MARK = "Phone call, not confirmed by the caller: ";
export const NO_WORDS = "Somebody called and there was sound, but no words could be recognised.";

const YES = new Set("yes yeah yep yup correct right ok okay sure exactly true".split(" ")), NO = new Set("no nope nah wrong incorrect not isnt".split(" "));
const FILLER = new Set("that thats this is its it please thank thanks you desk hello hi hey um uh hmm mm oh well fine good all all's a the bye goodbye i said say".split(" "));
const list = (text) => text.toLowerCase().replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** No content: only greetings, thanks, yes or no. */
export const empty = (text) => list(text).every((w) => FILLER.has(w) || YES.has(w) || NO.has(w));
const LEAD = /^(?:[^\p{L}]*(?:yes|yeah|yep|nope|no|(?:that['’]?s|that is|it['’]?s|it is) (?:not )?(?:right|correct|wrong|incorrect|it)|wrong|incorrect|correct)\b[\s,.!;:–-]*)+/iu;
const near = (a, b) => { if (a === b) return true; if (Math.min(a.length, b.length) < 5) return false; let row = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; } return row[b.length] <= 2; };
/**
 * A correction in one go: "Belepim, not Belozu", "not Belozu, Belepim", or only a place where the report names exactly one. -> the corrected report, or null.
 * It is always read back again, so a wrong guess here is heard before anybody says yes.
 */
export function correct(report, words, places = []) {
  const bare = (t) => t.trim().replace(/^(?:it['’]?s|it is|it was|i said|i meant|in|at|from|the|but|and)\s+/iu, "").replace(/^(?:in|at|from|the)\s+/iu, "").replace(/[\s.,!?;:]+$/u, ""), text = words.trim().replace(/[.!?]+$/, "");
  const swap = (wrong, right) => { const w = bare(wrong), r = bare(right); if (!w || !r || r.split(/\s+/).length > 5) return null; const size = w.split(/\s+/).length, at = [...report.matchAll(/[\p{L}\p{N}'’-]+/gu)];
    for (let i = 0; i + size <= at.length; i++) { const from = at[i].index, last = at[i + size - 1], to = last.index + last[0].length; if (near(report.slice(from, to).toLowerCase(), w.toLowerCase())) return report.slice(0, from) + r + report.slice(to); } return null; };
  let m = /^(.+?)[\s,;.]+(?:and )?not (.+)$/iu.exec(text); if (m) { const x = swap(m[2], m[1]); if (x) return x; }
  m = /^not (.+?)(?:[,;.]| but)\s*(?:but )?(.+)$/iu.exec(text); if (m) { const x = swap(m[1], m[2]); if (x) return x; }
  const known = (w) => places.find((p) => near(p.toLowerCase(), w.toLowerCase())), named = [...new Set((report.match(/[\p{L}'’-]+/gu) ?? []).filter(known))], one = bare(text);
  return known(one) && named.length === 1 ? swap(named[0], one) : null;
}
/** "not Belozu" and nothing else: the place that is denied, or null. It is never a part of the report. */
export const denied = (words, places = []) => { const m = /^(?:and |but )?not (?:in |at |from )?(\S+?)[.,!?]*$/iu.exec(words.trim()); return (m && places.find((p) => near(p.toLowerCase(), m[1].toLowerCase()))) || null; };
/** Could these first words be the desk's own, picked up by the microphone? */
export const maybeOwn = (text, spoken) => { const own = new Set(list(spoken ?? "")); return list(text).every((w) => own.has(w)); };
/**
 * What an answer to "Is that right?" says. `more`: words beyond yes and no, which must never be lost.
 * "No" wins over "right" ("that's not right"). A no in the middle of a sentence ("we have no medicine") is no answer.
 */
export function answerIn(text) {
  if (clear(text, "", { report: true }) === "yes") return { answer: "yes", more: "" };
  const words = list(text), more = empty(text) ? "" : text.trim(), first = words.find((w) => !FILLER.has(w));
  const said = more ? (["yes", "yeah", "yep", "no", "nope", "wrong", "incorrect"].includes(first) && words.indexOf(first) < 2 && !/^no (more|medicine|one|body|water|food|child|children|spaq)\b/.test(words.slice(words.indexOf(first)).join(" ")) ? [first] : []) : words;
  const answer = said.some((w) => NO.has(w)) ? "no" : said.some((w) => YES.has(w)) ? "yes" : null;
  return { answer, more: more && answer ? more.replace(LEAD, "") : more };
}
const plain = (t) => list(t).join(" "), NAY = "(?:no|nope|nah)", THANKS = "please(?: do)?|thanks|thank you(?: very much| so much)?";
/** Agreement in ordinary words (decided on 24 December); each of these counts on its own. */
const YEA = "(?:yes|yeah|yep|yup|ok|okay|alright|all right|sure|of course|correct|exactly|absolutely|definitely|(?:thats|that is|its|it is) (?:right|correct)|(?:lets )?(?:do|go for) (?:it|that)|go ahead|i (?:agree|approve)(?: it| that)?)";
/** Only beside a yes: alone, "that's okay, thank you" and "fine, thanks" often mean "no need". */
const MILD = "(?:thats |that is |its |it is )(?:fine|good|okay|ok|all right)|(?:very )?(?:fine|good)";
const ALSO_YES = `${THANKS}|${MILD}|do so|(?:ask|send) (?:them|it)(?: now)?|ask the warehouse(?: now)?|you (?:may|can)(?: (?:do|ask|send) (?:it|that|them|so))?|now`, MEDICINE = "(?:ask |send |ask the warehouse )?(?:for )?more medicine";
const ALSO_NO = `${THANKS}|not (?:now|yet|today)|(?:please )?(?:i )?(?:dont|do not)(?: (?:ask|send)(?: them| it| the warehouse| again)?| (?:do|want|need) (?:it|that))?|we have enough|no need|leave it`;
const AMOUNT = /\d|\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|dozen|half|double|doses?|boxes|packs)\b/;
/** A yes that also names an amount. Asking the warehouse can't carry one yet, and it must not get lost silently. */
export const yesWithAmount = (text) => { const t = plain(text); return !asks(text) && AMOUNT.test(t) && new RegExp(`^(?:(?:um|uh|well|oh) )*${YEA} `).test(t) && !/\b(?:no|not|dont|but|if|wait)\b/.test(t); };
const NO_NEWS = new Set("yes but only yeah yep yup ok okay sure right correct please thanks thank you um uh well oh hm hmm hello hi and so for in at to of the a it is its this that village place warehouse ask send need needs want wants more medicine spaq tablets".split(" "));
/** Does an answer about the warehouse hold more than the answer? Then those words may be news, and they are kept. amount: the desk has just answered the amount itself. */
export const beyond = (text, places = [], amount = false) => list(places.reduce((t, p) => t.replace(new RegExp(p.replace(/[^\p{L}\p{N} ]/gu, "."), "giu"), " "), text)).some((w) => !NO_NEWS.has(w) && !(amount && AMOUNT.test(w)));
/** Asks something, so it answers nothing. */
export const asks = (text) => /\?\s*$|^\W*(?:(?:and|but|so|okay|ok|well|sorry)\W+)*(?:what|who|why|how|when|where|which|if|is|are|was|were|does|do (?:i|you|we|they)|did|has|have|can|could|should|shall|would|will)\b/i.test(text);
const MY = "(?:my|our|the) (?:own |last |latest |earlier )?(?:reports?|calls?|messages?|requests?)", TO_DESK = new RegExp(`^(?:(?:and|but|so|ok|okay|well|sorry|please|hello|hi|hey|thanks|thank you) )*(?:${[
  "who (?:are you|is this|is speaking|am i (?:talking|speaking) to)", "are you (?:a |an )?(?:real|human|person|robot|machine|computer|ai)(?: person)?", "what (?:can|do) you do(?: for (?:me|us))?", "how can you help(?: me| us)?(?: with)?",
  "(?:what is|whats) (?:open|new|going on|happening|waiting)(?: (?:in|for) (?:my|our) (?:area|place|answer))?(?: (?:today|now))?", `(?:what (?:became|has become) of|what (?:has )?happened (?:to|with)|what about|where is|how is) ${MY}`,
  "what did (?:i|we) report(?: (?:today|yesterday|last))?", `(?:can i (?:ask for|have|get) |is there |do you have |have you )?(?:any )?news (?:of|on|about) ${MY}`, `(?:did|has|have|was|were) ${MY} (?:arrived?|come|gone|go|been)(?: (?:through|passed on|sent|read|seen))?`,
  "who (?:decides|approves|answers)(?: (?:that|this|it|about (?:that|this|it)|whether the warehouse is asked))?", "can i ask (?:you )?(?:something|a question)",
].join("|")})(?: please)?$`);
const WANTS = /^(?:(?:hello|hi|hey|yes|please) )*(?:i|we) (?:want|need|would like|have) to (?:report something|make a report)(?: please)?$/;
/** Only a question to the desk itself, or only the wish to report: nothing in it is news, so it is never taken down. Whole sentences from a short list, because "Can you send medicine to Belozu?" is a report as much as a question. */
export const toDesk = (text) => { const all = text.split(/(?<=[.!?])\s+/).map(plain).filter(Boolean); return !all.length ? null : all.every((s) => WANTS.test(s)) ? "tell" : all.every((s) => TO_DESK.test(s) || WANTS.test(s)) ? "question" : null; };
/**
 * An answer that sets something off: a plain "yes" or a plain "no", and beside it only a few phrases that change nothing. Whole phrases, not single words: "Yes, send 500" and "Yes, so" are no answer.
 * Everything else is null, and the desk asks again. question: the open question; a place it names may be repeated ("Yes, for Triavizu"), and "ask again" only answers a question about that.
 * report: it is about a report that was read back. There "more medicine" may be news, so it isn't a part of the yes.
 */
export function clear(text, question = "", { report = false } = {}) {
  const t = plain(text), place = (question.match(/(?<=[\p{L},] )\p{Lu}[\p{L}'’-]+/gu) ?? []).map(plain).join("|"), lead = "(?:(?:um|uh|well|oh|hm|hmm|please|sorry) )*"; if (!t || text.includes("?")) return null;
  const at = place ? [`for (?:${place})`, `(?:to|in) (?:${place})`] : [], again = /\bagain\b/i.test(question) ? ["(?:ask |send )?(?:them |it )?again"] : [], more = report ? [] : [MEDICINE];
  const fits = (own, beside) => new RegExp(`^${lead}${own}(?: (?:${own}|${beside.join("|")}))*$`, "u").test(t);
  if (fits(`(?:(?:${MILD}) )?${YEA}`, [ALSO_YES, ...more, ...at, ...again])) return "yes";
  return fits(NAY, [ALSO_NO, ...at.map((x) => `not ${x}`)]) || /^(?:please )?(?:dont|do not) (?:do (?:it|that)|(?:ask|send)(?: them| it| the warehouse)?)(?: please)?$|^please dont$/.test(t) ? "no" : null;
}
/** A question about the answer, or a hesitation: "Should I say yes?", "I can't say yes yet", "yes, but wait". Neither an answer nor a part of the report, so the desk asks again. */
export function wavers(text) {
  const t = text.trim().toLowerCase().replace(/’/g, "'"), size = t.split(/\s+/).length; if (size > 12) return false;
  if (/^\W*(?:(?:hello|hi|hmm?|um|uh|well|so|ok|okay|yes|yeah|yep|no|sure|exactly|right|correct|(?:that's|that is|it's|it is) (?:right|correct))\W*)+\?+\W*$/.test(t) || /^(?:is|was) (?:that|this|it) (?:right|correct)\W*$/.test(t)) return true;
  if (/\byes or no\b|\byes means?\b|^\W*(?:yes|yeah|ok|okay)\W+(?:(?:what|why|who)\b.*\?\W*$|what (?:does|do|is|for)\b)/.test(t)) return true;
  if (/\byes\b|\bsay no\b|\bno means?\b/.test(t) && (/^\W*(?:(?:and|but|so|ok|okay|well|sorry)\W+)*(?:what|who|why|how|when|where|which|if|is|are|does|do|did|can|could|should|shall|would|will)\b/.test(t) || /\b(?:if|when|should|must|do) (?:i|we) (?:say|answer|press)\b/.test(t))) return true;
  return /^\W*(?:(?:yes|yeah|no|ok|okay|but|well|um|uh|hmm?|sorry|please|just)\W+)*(?:but|(?:i )?(?:can't|cannot|can not|couldn't|don't|do not|won't) (?:say (?:yes|no|that)|know)(?: yet| now)?|(?:(?:i'm|i am) )?not (?:sure|yet|yes)(?: yet)?|wait(?: (?:a|one) (?:moment|minute|second|bit))?|hold on|(?:one|a) (?:moment|minute|second)|let me (?:think|see|check)|maybe|perhaps)(?:\W+please)?\W*$/.test(t);
}
/** The desk's own voice, picked up by the caller's microphone. Short answers never count as that. */
export function echo(text, spoken) {
  const words = list(text), own = new Set(list(spoken ?? ""));
  return words.length >= 3 && words.filter((w) => own.has(w)).length / words.length >= 0.8;
}
const OWN_PERSON = /^(?:i|my|me|we|our|us|mine)$/;
/** Is that the desk hearing itself? Not if a person must have said it: "What is open in my area?" after "... what is open in your area." Typed words are never asked about here. */
export function ownWords(text, spoken) {
  if (!echo(text, spoken)) return false; const own = new Set(list(spoken ?? "")), words = list(text);
  return !words.some((w) => OWN_PERSON.test(w) && !own.has(w)) && !(asks(text) && !/\?/.test(spoken ?? "") && !words.some((w) => /^yours?$/.test(w)));
}
/**
 * "Is that right? Please say yes or no.", or a piece of it: whoever repeats the desk's question hasn't answered it, be it the caller or the desk's own voice, misheard with an "I" in it.
 * "Right", "that's right" and "yes, that right" are answers; "that right" and "I right" alone may be a piece of the question.
 */
export function repeats(text) {
  const all = list(text), own = all.filter((w) => !OWN_PERSON.test(w)), t = own.join(" "), asked = new Set(list(SAY.answer));
  if (!own.length || !own.every((w) => asked.has(w))) return false; // one word of the caller's own, and it may be an addition: "There is little or no medicine left"
  if (/\b(?:is that|please say|say yes|say no|yes or|or no|right please)\b/.test(t) || t === "or") return true;
  return !/^(?:yes|yeah|yep|yup|ok|okay|correct|exactly|sure)\b/.test(t) && (/\bthat right\b/.test(t) || (all.length > t.split(" ").length && /^(?:(?:is|that|right|please|say|yes|or|no)(?: |$))+$/.test(t)));
}
/**
 * What the desk has been saying since the caller's words began: they may arrive a sentence later. In the first moments of a sentence the one before belongs to it as well.
 * lone(text): spoken words that are all in there, or are just the end of the desk's sentence ("right" after "Is that right?"). They are no answer; the desk asks again.
 */
export function ownSpeech() {
  let now = "", before = "", until = 0, since = ""; const recent = () => (Date.now() < until ? `${before} ${now}` : now);
  return {
    says(text, recently) { before = recently && !text.startsWith(SAY.sorry) ? now : ""; until = Date.now() + 1500; now = text; if (since) since += ` ${text}`; },
    begins(talking) { if (talking) since ||= recent(); },
    over() { since = ""; },
    lone(text, talking, justOver) {
      if (!text) return false; if (since || talking) return maybeOwn(text, `${since} ${recent()}`);
      const t = list(text).join(" "); return justOver && answerIn(text).answer === "yes" && ` ${list(now).join(" ")}`.endsWith(` ${t}`);
    },
  };
}
export const MAX = 1000, ROOM = MAX - MARK.length - 24; // 24: "Part 12 of 34: " and a little
/** Pieces of at most ROOM characters, cut between sentences or words. Only a single longer word is cut inside. Nothing is left out. */
export function split(text) {
  const parts = []; let rest = text.trim();
  while (rest.length > ROOM) {
    const head = rest.slice(0, ROOM + 1);
    let at = Math.max(head.lastIndexOf(". "), head.lastIndexOf("? "), head.lastIndexOf("! "), head.lastIndexOf("\n")) + 1;
    if (at < ROOM / 2) at = Math.max(head.lastIndexOf(" "), head.lastIndexOf("\n"));
    if (at <= 0) { at = ROOM; if (/[\uD800-\uDBFF]/.test(rest[at - 1])) at--; }
    parts.push(rest.slice(0, at).trim()); rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts.length < 2 ? parts : parts.map((p, i) => `Part ${i + 1} of ${parts.length}: ${p}`);
}
