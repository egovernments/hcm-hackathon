/**
 * Names in Latin letters, whatever script the speech recogniser wrote.
 *
 * A transcript can come back partly in Hindi script. A name must reach HCM and
 * the earphone in Latin letters, so:
 *
 *  - the prompt asks the model to write every name in Latin letters;
 *  - a name that still arrives in Devanagari is transliterated here;
 *  - a name in any other non-Latin script is refused, and the model is asked
 *    again (analyse.ts);
 *  - the check that a name was really said compares a Latin name with the
 *    transliterated transcript, by consonants, because "Lakshmi" and "Laxmi"
 *    are the same name.
 *
 * Only Devanagari is transliterated in code. It is a plain letter-by-letter
 * reading with the usual dropped short "a" - good enough for names, not a
 * general Hindi romaniser.
 */

const CONSONANTS: Record<string, string> = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n',
  च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n',
  त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm',
  य: 'y', र: 'r', ल: 'l', व: 'v', ळ: 'l',
  श: 'sh', ष: 'sh', स: 's', ह: 'h',
  क़: 'q', ख़: 'kh', ग़: 'g', ज़: 'z', ड़: 'r', ढ़: 'rh', फ़: 'f',
};
/** Consonant + nukta, when typed as two code points. */
const WITH_NUKTA: Record<string, string> = { क: 'q', ख: 'kh', ग: 'g', ज: 'z', ड: 'r', ढ: 'rh', फ: 'f' };
const VOWELS: Record<string, string> = {
  अ: 'a', आ: 'a', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ऋ: 'ri',
  ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o', ऍ: 'e', ॲ: 'e',
};
const MATRAS: Record<string, string> = {
  'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e',
};
const VIRAMA = '्';
const NUKTA = '़';
const SIGNS: Record<string, string> = { 'ं': 'n', 'ँ': 'n', 'ः': 'h' };

const DEVANAGARI = /\p{Script=Devanagari}/u;
const NOT_LATIN = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;
const DEVANAGARI_WORD = /[\p{Script=Devanagari}\u093C\u094D]+/gu;

/** True when the text holds a letter that is not Latin. */
export function hasNonLatin(text: string): boolean {
  return NOT_LATIN.test(text);
}

interface Syllable {
  consonant: string;
  /** '' = no vowel (virama); null = the unwritten short "a". */
  vowel: string | null;
}

function transliterateWord(word: string): string {
  const syllables: Syllable[] = [];
  const chars = [...word.normalize('NFC')];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    const next = chars[i + 1];
    if (ch in VOWELS) {
      syllables.push({ consonant: '', vowel: VOWELS[ch]! });
    } else if (ch in CONSONANTS) {
      let consonant = CONSONANTS[ch]!;
      let at = i;
      if (next === NUKTA) {
        consonant = WITH_NUKTA[ch] ?? consonant;
        at += 1;
      }
      const after = chars[at + 1];
      if (after === VIRAMA) {
        syllables.push({ consonant, vowel: '' });
        at += 1;
      } else if (after !== undefined && after in MATRAS) {
        syllables.push({ consonant, vowel: MATRAS[after]! });
        at += 1;
      } else {
        syllables.push({ consonant, vowel: null });
      }
      i = at;
    } else if (ch in SIGNS) {
      syllables.push({ consonant: SIGNS[ch]!, vowel: '' });
    }
  }

  // The short "a" is silent at the end of a word, and between a syllable that
  // has a vowel and one that has its own written vowel ("Kamala" is Kamla).
  const sounded = (s: Syllable | undefined) => s !== undefined && s.vowel !== '';
  for (let i = syllables.length - 1; i >= 0; i--) {
    const s = syllables[i]!;
    if (s.vowel !== null || !s.consonant) continue;
    const last = i === syllables.length - 1;
    const next = syllables[i + 1];
    const medial =
      i > 0 &&
      sounded(syllables[i - 1]) &&
      next !== undefined &&
      next.consonant !== '' &&
      typeof next.vowel === 'string' &&
      next.vowel !== '' &&
      i + 1 === syllables.length - 1;
    s.vowel = (last && syllables.length > 1) || medial ? '' : 'a';
  }
  return syllables.map((s) => s.consonant + (s.vowel ?? 'a')).join('');
}

/** Devanagari words in the text rewritten in Latin letters; the rest untouched. */
export function devanagariToLatin(text: string): string {
  return text.replace(DEVANAGARI_WORD, (word) => transliterateWord(word));
}

/**
 * A name in Latin letters: Devanagari is transliterated and each word starts
 * with a capital. Null when it still holds letters of another script.
 */
export function latinName(name: string): string | null {
  if (!DEVANAGARI.test(name)) return hasNonLatin(name) ? null : name;
  const latin = devanagariToLatin(name)
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
  return hasNonLatin(latin) ? null : latin;
}

/** The consonants of a name, so that spellings of one name compare equal. */
function skeleton(word: string): string {
  return word
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f')
    .replace(/x/g, 'ks')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/q|c(?!h)/g, 'k')
    .replace(/[aeiouhy]/g, '')
    .replace(/(.)\1+/g, '$1');
}

/**
 * Whether a Latin name can be found in a transcript written in another script.
 * True for a transcript in a script that cannot be read here: the name cannot
 * be checked, and asking for it again would only bring the same script back.
 */
export function nameInOtherScript(transcript: string, name: string): boolean {
  if (!hasNonLatin(transcript)) return false;
  const first = name.trim().split(/\s+/)[0] ?? '';
  const wanted = skeleton(first);
  if (!wanted) return false;
  const words = transcript.match(DEVANAGARI_WORD) ?? [];
  if (words.some((word) => skeleton(transliterateWord(word)) === wanted)) return true;
  // Letters that are neither Latin nor Devanagari: unreadable here.
  return hasNonLatin(transcript.replace(DEVANAGARI_WORD, ' '));
}
