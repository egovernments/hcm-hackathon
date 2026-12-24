// Reading an answer aloud: the best voice this browser has, in the language of the answer, one sentence at a time.
const synth = globalThis.speechSynthesis;
export const canSay = Boolean(synth);

// Everyday words that tell the languages apart. Hindi typed in English letters counts as Hindi.
const COMMON = {
  en: 'the is are and in of from to there no not can campaigns between which this',
  fr: 'le la les des du et est sont une il dans pas campagnes entre au aux pour quelles quels où quand puis-je ce mois ici',
  pt: 'o os as da do das dos em não há são uma campanhas entre para com e quais onde quando posso dias este neste mês',
  es: 'el los las del en y es son una hay no campañas entre para con qué cuáles dónde cuándo puedo días libres este mes',
  sw: 'ya wa na kwa ni katika hakuna kuna kampeni hii hizi kati za zipi zipo lini wapi nini mwezi wiki naweza kufanya zitafanyika',
  hi: 'hai hain mein ka ke ki ko nahi aur se koi yeh campaigns wala chal rahe kya kab kahan kaun kaunse kaunsa kitne raha rahi',
};
const SETS = Object.entries(COMMON).map(([lang, words]) => [lang, new Set(words.split(' '))]);

export function languageOf(text, chosen = 'en') {
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const [best] = SETS.map(([lang, set]) => ({ lang, n: words.filter((w) => set.has(w)).length + (chosen.startsWith(lang) ? 0.5 : 0) })).sort((a, b) => b.n - a.n);
  return best.n >= 1 ? best.lang : chosen.slice(0, 2);
}

// The language of a question by name, only when it is clear and not English.
const NAMES = { fr: 'French', pt: 'Portuguese', es: 'Spanish', sw: 'Swahili', hi: 'Hindi in English letters' };
export function languageIn(text) {
  if (/[\u0900-\u097F]/.test(text)) return 'Hindi';
  if (/[\u0600-\u06FF]/.test(text)) return 'Arabic';
  const words = new Set(text.toLowerCase().match(/\p{L}+/gu) ?? []);
  const [best, next] = SETS.map(([lang, set]) => ({ lang, n: [...words].filter((w) => set.has(w)).length })).sort((a, b) => b.n - a.n);
  return best.n >= 2 && best.n > next.n ? NAMES[best.lang] ?? null : null;
}

// Newer voices sound like a person, the old built-in ones like a machine.
function score(voice, region) {
  const name = voice.name.toLowerCase();
  return (/natural|neural/.test(name) ? 100 : /premium|enhanced|siri/.test(name) ? 80 : name.startsWith('google') ? 60 : 0)
    + (voice.lang.replace('_', '-') === region ? 15 : 0) + (/female|neerja|samantha|zira|kalpana/.test(name) ? 10 : 0) + (voice.localService ? 0 : 1);
}
export function pickVoice(voices, lang, region = '') {
  return voices.filter((v) => v.lang.slice(0, 2).toLowerCase() === lang).sort((a, b) => score(b, region) - score(a, region));
}

// For the ear: a year is said once, not with every date.
export function forTheEar(text) {
  const said = new Set();
  return text.replace(/(\d{1,2}(?:er|º)?(?: de)? \p{L}{3,}\.?)(?: de)? (\d{4})\b/gu, (whole, day, year) => { if (said.has(year)) return day; said.add(year); return whole; }).replace(/\s*\n+\s*/g, '. ').replace(/([.!?:])\. /g, '$1 ');
}
// Short parts, because Chrome goes silent in the middle of a long one.
export const parts = (text) => (text.match(/[^.!?।]+(?:[.!?।]+(?=\s|$)|[.!?।]+|$)/gu) ?? [text]).reduce((all, s) => {
  const last = all.at(-1);
  if (last !== undefined && !/[.!?।]\s*$/u.test(last)) all[all.length - 1] = last + s; else all.push(s);
  return all;
}, []).map((s) => s.trim()).filter(Boolean);

// What is said, part by part, with the place of each part and word in the text on the screen.
const WORD = /[\p{L}\p{M}\p{N}'’-]+/gu;
export function saidParts(text) {
  const shown = [...text.matchAll(WORD)];
  let at = 0;
  return parts(forTheEar(text)).map((said) => {
    const words = [];
    for (const m of said.matchAll(WORD)) {
      const i = shown.findIndex((w, k) => k >= at && w[0] === m[0]);
      if (i < 0) continue;
      at = i + 1;
      words.push({ said: m.index, from: shown[i].index, to: shown[i].index + m[0].length });
    }
    return { said, words };
  }).filter((p) => p.words.length).map((p, i, all) => {
    const from = i ? p.words[0].from : 0;
    return { ...p, from, to: from + text.slice(from, all[i + 1]?.words[0].from).trimEnd().length };
  });
}

const ready = () => new Promise((done) => {
  if (synth.getVoices().length) { done(synth.getVoices()); return; }
  const end = () => done(synth.getVoices());
  synth.addEventListener('voiceschanged', end, { once: true });
  setTimeout(end, 1500);
});
if (canSay) synth.getVoices();

let turn = 0;
export const hush = () => { turn += 1; synth?.cancel(); };

// onEnd gets "noVoice" when this browser cannot speak the language. A wrong accent would only confuse.
// onSaid gets the part being said, and the word in it from the voices that tell. The online voices in Chrome do not.
// `from` is the part to begin with: after a pause the sentence that was cut off is read again from its start, because
// the browsers' own pause does not work with every voice.
export async function sayAloud(text, chosen, onEnd, onSaid = () => {}, from = 0) {
  hush();
  const mine = turn;
  const lang = languageOf(text, chosen);
  const voices = await ready();
  if (mine !== turn) { onEnd(); return; }
  const mixed = lang === 'hi' && !/[\u0900-\u097F]/.test(text) ? voices.filter((v) => v.lang.replace('_', '-') === 'en-IN') : [];
  const choice = [...mixed, ...pickVoice(voices, lang, chosen.slice(0, 2) === lang ? chosen : '')];
  if (!choice.length) { onEnd('noVoice'); return; }
  const queue = saidParts(text);
  let at = from < queue.length ? from : 0;
  let voice = choice[0];
  const next = () => {
    if (mine !== turn || at >= queue.length) { onEnd(); return; }
    const u = new SpeechSynthesisUtterance(queue[at].said);
    u.voice = voice;
    u.lang = voice.lang;
    const part = queue[at];
    const place = at;
    u.onstart = () => { if (mine === turn) onSaid(part, undefined, place); };
    u.onboundary = (e) => { const word = e.name === 'word' && mine === turn && part.words.find((w) => w.said === e.charIndex); if (word) onSaid(part, word, place); };
    u.onend = () => { at += 1; next(); };
    u.onerror = () => {
      // An online voice without a connection: go on with one that is on the device.
      const local = choice.find((v) => v.localService);
      if (mine === turn && !voice.localService && local) { voice = local; next(); } else onEnd();
    };
    synth.speak(u);
  };
  next();
}
