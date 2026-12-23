// Two checks on what a person types, before anything is sent to the AI or saved.
import { readFileSync } from 'node:fs';

const LOOKALIKE = Object.fromEntries([...'аеорсухѕіјкмтвнοαερτνκιυ'].map((c, i) => [c, 'aeopcyxsijkmtbhoaeptvkiu'[i]]));
const STANDS_FOR = { '@': 'a', 0: 'o', 1: 'i', 3: 'e', $: 's', 4: 'a', 5: 's', 7: 't', 8: 'b' };

// Undoes the usual disguises: hidden characters, styled and look-alike letters, sh1t, f.u.c.k, fuuuck.
export function normalise(said) {
  let s = said.replace(/\p{Cf}/gu, '').normalize('NFKD').replace(/(?<=\p{Script=Latin})\p{M}+/gu, '').normalize('NFC').toLowerCase();
  s = [...s].map((c) => LOOKALIKE[c] ?? c).join('');
  s = s.replace(/\S+/g, (w) => (/\p{L}/u.test(w) ? w.replace(/[@01345$78]/g, (c) => STANDS_FOR[c]).replace(/(?<=\p{L})!(?=\p{L})/gu, 'i') : w));
  s = s.replace(/(?<=(?<![\p{L}\p{N}])\p{L})[._\- ](?=\p{L}(?![\p{L}\p{N}*#%]))/gu, '');
  s = s.replace(/(?<=\p{L})[#%](?=[\p{L}*#%])|(?<=[\p{L}*])[#%](?=\p{L})/gu, '*');
  return s.replace(/(\p{L})\1{2,}/gu, '$1');
}
const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function load(name) {
  return readFileSync(new URL(`../../knowledge/guard/${name}.txt`, import.meta.url), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((line) => {
    const stem = line.endsWith('*');
    const text = normalise(stem ? line.slice(0, -1) : line);
    if (text.length < 3) throw new Error(`Word too short in guard/${name}.txt: ${line}`);
    return { text, stem, whole: new RegExp(`(?<![\\p{L}\\p{N}])${quote(text)}${stem ? '\\p{L}*' : ''}(?![\\p{L}\\p{N}])`, 'u') };
  });
}
const RUDE = [...load('abusive'), ...load('explicit')];
const ALLOWED = load('allowed');

export function isRude(said) {
  let text = normalise(said);
  for (const a of ALLOWED) text = text.replace(new RegExp(a.whole, 'gu'), ' ');
  if (RUDE.some((w) => w.whole.test(text))) return true;
  const single = text.replace(/(\p{L})\1+/gu, '$1');
  if (single !== text && RUDE.some((w) => !/(\p{L})\1/u.test(w.text) && w.whole.test(single))) return true;
  // Letters hidden by stars: each run stands for one to three letters.
  return text.split(/[^\p{L}*]+/u).filter((t) => t.includes('*') && t.replace(/\*/g, '').length > 1).some((token) => {
    const mask = new RegExp(`^${token.split(/\*+/).map(quote).join('\\p{L}{1,3}')}$`, 'u');
    const tail = token.replace(/^.*\*/, '');
    return RUDE.some((w) => mask.test(w.text) || (w.stem && [...tail].some((_, i) => mask.test(w.text + tail.slice(i)))));
  });
}

const NAME = String.raw`[\p{L}'’.-]+(?:\s+[\p{L}'’.-]+)?`;
const CAPS = String.raw`\p{Lu}\p{Ll}[\p{L}'’]*(?:\s+\p{Lu}\p{Ll}[\p{L}'’]*){0,2}`;
const digits = (s) => (s.match(/\p{Nd}/gu) ?? []).length;
const PERSONAL = [
  [new RegExp(String.raw`(my name(?:['’]?s| is)|i am called|mera naam|je m['’]appelle|meu nome [ée]|me chamo|me llamo|jina langu ni|मेरा नाम)\s+${NAME}`, 'giu'), '$1 [name]'],
  [new RegExp(String.raw`(?<![\p{L}\p{N}])((?:[Ii] am|[Ii]['’]m|[Mm]yself|[Dd]r|[Mm]rs?|[Mm]s|[Ss]hri|[Ss]mt)\.?)\s+(?!From|In|At|On|HCM)${CAPS}`, 'gu'), '$1 [name]'],
  [/\p{L}[\p{L}\p{N}.+_-]*\s*(?:@|\[at\]|\(at\))\s*[\p{L}\p{N}-]+(?:\s*(?:\.|\[dot\]|\(dot\))\s*[\p{L}\p{N}-]+)*|[\p{L}\p{N}.+_-]+\s+at\s+[\p{L}\p{N}-]+\s+dot\s+\p{L}{2,}/giu, '[email]'],
  [/(?<![\p{L}\p{N}])(otp|one[- ]?time (?:password|code|pin)|verification code|password|passcode|pin|mot de passe|senha|contraseña)(?!\p{L})(?:\s+(?:is|was|est|es)|\s*[:=])*\s*(?=\S*\p{Nd})\S{4,}/giu, '$1 [removed]'],
  [/(?<![\p{L}\p{N}])(aadhaa?r|passport|voter id|national id|nin|bvn|id (?:no\.?|number))(?!\p{L})(?:\s+(?:is|was)|\s*[:#=-])?\s*[\p{L}\p{N}][\p{L}\p{N} -]{4,}\p{Nd}/giu, '$1 [removed]'],
  [/(?<![\p{L}\p{N}-])\+?\p{Nd}[\p{Nd}\s().\/-]{7,24}\p{Nd}(?![\p{L}\p{N}])/gu, (m) => (digits(m) >= 9 && !isDates(m) ? '[number]' : m)],
  [/(?:ph|tel|mob|mobile|phone)?[:-]?\p{Nd}{10,}/giu, (m) => (/^\p{L}+[:-]?/u.exec(m)?.[0] ?? '') + '[number]'],
];
// "2027-01-12 2027-01-18" and "12/01/2027 - 18/01/2027" are dates, not phone numbers.
const isDates = (s) => s.replace(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/g, '').replace(/[\s-]|to/g, '') === '';

export function hidePersonal(said) {
  const text = PERSONAL.reduce((t, [pattern, put]) => t.replace(pattern, put), said);
  return { text, removed: text !== said };
}
