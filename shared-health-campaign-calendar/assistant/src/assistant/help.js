import { readFileSync } from 'node:fs';
import { clean } from './words.js';

const SMALL = new Set('a an and are be can do does for from how i in is it me my of on or our the this to we what when where which who why will with you your'.split(' '));
const words = (text) => clean(text).split(' ').filter((w) => w.length > 1 && !SMALL.has(w)).map((w) => (w.length > 4 ? w.replace(/(ing|es|s)$/, '') : w));

export function readHelp(text) {
  return text.replace(/<!--[\s\S]*?-->/g, '').split(/^## /m).slice(1).map((part) => {
    const [title, ...rest] = part.trim().split('\n');
    const also = rest.find((l) => l.startsWith('Also asked as:')) ?? '';
    return { title: title.trim(), body: rest.filter((l) => l !== also).join('\n').trim(), also: also.replace('Also asked as:', '') };
  });
}
export function createHelp(file = new URL('../../knowledge/help.md', import.meta.url)) {
  const entries = readHelp(readFileSync(file, 'utf8')).map((e) => ({ ...e, sets: [words(e.title), words(e.also), words(e.body)].map((w) => new Set(w)) }));
  return {
    entries,
    search(query, most = 3) {
      const asked = [...new Set(words(query))];
      return entries.map((e) => ({ e, score: asked.reduce((n, w) => n + (e.sets[0].has(w) ? 4 : 0) + (e.sets[1].has(w) ? 3 : 0) + (e.sets[2].has(w) ? 1 : 0), 0) }))
        .filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, most).map(({ e }) => ({ title: e.title, text: e.body }));
    },
  };
}
export function createLinks(settings, file = new URL('../../knowledge/links.json', import.meta.url)) {
  const { links } = JSON.parse(readFileSync(file, 'utf8'));
  const ready = new Map();
  for (const l of links) {
    const url = l.url ?? settings[l.setting];
    if (url && /^https?:\/\//.test(url)) ready.set(l.id, { id: l.id, text: l.text, url });
  }
  return ready;
}
