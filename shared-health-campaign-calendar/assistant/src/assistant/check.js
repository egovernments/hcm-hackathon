// The last look at an answer. A figure or date that was not read from the calendar never reaches the person.
// Month names in the languages people ask in most, so that a wrong month is caught there too.
const MONTHS = [
  'jan january janvier janeiro januari जनवरी enero يناير', 'feb february février fevrier fevereiro februari फरवरी फ़रवरी febrero فبراير', 'mar march mars março marco machi मार्च marzo مارس',
  'apr april avril abril aprili अप्रैल أبريل ابريل إبريل', 'may mai maio mei मई mayo مايو', 'jun june juin junho juni जून junio يونيو', 'jul july juillet julho julai जुलाई julio يوليو',
  'aug august août aout agosto agosti अगस्त أغسطس اغسطس', 'sep sept september septembre setembro septemba सितंबर सितम्बर septiembre setiembre سبتمبر', 'oct october octobre outubro oktoba अक्टूबर अक्तूबर octubre أكتوبر اكتوبر',
  'nov november novembre novembro novemba नवंबर नवम्बर noviembre نوفمبر', 'dec december décembre decembre dezembro desemba दिसंबर दिसम्बर diciembre ديسمبر',
].map((line) => line.normalize('NFC').split(' '));
const INDEX = new Map(MONTHS.flatMap((names, i) => names.map((n) => [n, i])));
const monthIndex = (word) => INDEX.get(word.toLowerCase());
const M = `(${[...INDEX.keys()].sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}\\p{M}])\\.?`;
const NTH = '(?:st|nd|rd|th|er|º|ª)?';
const JOIN = '(?:to|and|se|au|et|a|e|hadi|al|y|إلى|से|-|\u2013)';
const DAY_FIRST = new RegExp(`(?<!\\d)(\\d{1,2})${NTH}(?:\\s*${JOIN}\\s*(\\d{1,2})${NTH})?\\s+(?:of\\s+|de\\s+)?${M}`, 'giu');
const MONTH_FIRST = new RegExp(`(?<![\\p{L}\\p{M}])${M}\\s+(\\d{1,2})${NTH}(?!\\d)(?:\\s*(?:to|-|\u2013)\\s*(\\d{1,2})(?!\\d))?`, 'giu');
const ISO = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
const WORDS = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const THINGS = '(?:\\s+[\\p{L}-]+){0,2}?\\s+(?:campaigns?|clashes|clash|districts?|days?|organisations?|regions?|states?|changes?|countries|stretch(?:es)?|campagnes?|jours?|régions?|campanhas?|dias?|distritos?|regiões|conflitos?|conflits?|chevauchements?)\\b';
const COUNTED = new RegExp(`\\b(${WORDS.join('|')})${THINGS}`, 'giu');
const COUNTED_FIGURE = new RegExp(`(?<![\\d.,])(\\d+)${THINGS}`, 'giu');

// Digits of other scripts are read as ordinary ones.
const plain = (text) => text.replace(/\p{Nd}/gu, (d) => {
  if (d <= '9') return d;
  const code = d.codePointAt(0);
  let zero = code;
  while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1)) && code - zero < 9) zero -= 1;
  return String(code - zero);
});

function read(raw) {
  let text = plain(raw).normalize('NFC');
  const days = [];
  const take = (d, m) => { if (d !== undefined && m !== undefined) days.push(`${Number(d)}/${m}`); };
  text = text.replace(ISO, (_, y, m, d) => { take(d, Number(m) - 1); return ` ${y} `; });
  text = text.replace(DAY_FIRST, (_, a, b, m) => { take(a, monthIndex(m)); take(b, monthIndex(m)); return ' '; });
  text = text.replace(MONTH_FIRST, (_, m, a, b) => { take(a, monthIndex(m)); take(b, monthIndex(m)); return ' '; });
  const figures = [...text.matchAll(/\d+(?:[.,]\d+)*/g)].map((x) => x[0].replace(/,/g, '').replace(/^0+(?=\d)/, ''));
  const counted = [...text.matchAll(COUNTED)].map((x) => String(WORDS.indexOf(x[1].toLowerCase()))).filter((n) => n !== '1');
  // "9 campaigns" is a count. That 9 January was read somewhere does not make it right.
  const counts = [...text.matchAll(COUNTED_FIGURE)].map((x) => x[1].replace(/^0+(?=\d)/, ''));
  return { days, figures, counted: [...counted, ...counts] };
}

const NUMBER_SOON = new RegExp(`\\p{Nd}|\\b(?:${WORDS.join('|')})\\b`, 'iu');

export function createCheck(facts = [[], [], []]) {
  const [days, figures, dayNumbers] = facts.map((f) => new Set(f));
  const wrong = (sentence) => {
    const r = read(sentence.replace(/^\s*\d{1,2}[.)](?:\s|$)/, ''));
    return r.days.some((d) => !days.has(d)) || r.figures.some((f) => !figures.has(f) && !dayNumbers.has(f)) || r.counted.some((f) => !figures.has(f));
  };
  const split = (text) => text.split(/(?<=[.!?\u0964])\s+|\n/).filter((s) => s.trim());
  return {
    facts: () => [[...days], [...figures], [...dayNumbers]],
    know(value) {
      const r = read(typeof value === 'string' ? value : JSON.stringify(value));
      r.days.forEach((d) => days.add(d));
      r.figures.forEach((f) => figures.add(f));
      r.counted.forEach((f) => figures.add(f));
      for (const d of r.days) dayNumbers.add(d.split('/')[0]);
    },
    // What may be shown of an answer that is still being written: whole sentences whose figures hold, then the
    // last one only while it has no figure. Nothing after a wrong sentence, because the answer is then written again.
    soFar(text) {
      const parts = text.split(/(?<=[.!?\u0964])(?=\s)|(?<=\n)/);
      let shown = '';
      for (const [i, part] of parts.entries()) {
        const whole = i < parts.length - 1;
        if (whole ? wrong(part) : NUMBER_SOON.test(part)) break;
        shown += whole ? part : part.replace(/\S*$/, '');
      }
      return shown.trimEnd();
    },
    unconfirmed: (text) => split(text).filter(wrong),
    keep(text) {
      return text.split('\n').map((l) => (l.trim() ? l.split(/(?<=[.!?\u0964])\s+/).filter((s) => !wrong(s)).join(' ') : l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    },
  };
}
