/**
 * Finds commands in committed transcript text. Every command starts with
 * "dastak", so "okay", "same", "done", "new" or "cancel" alone are never one.
 */

import type { Command } from './engine.js';

// ---------------------------------------------------------------------------
// Every accepted spelling and mishearing lives here. Words are lower case.
// ---------------------------------------------------------------------------

/** Ways "Dastak" arrives that are not ordinary English. */
const WAKE = ['dastak', 'dustak', 'dastaak', 'dasthak', 'dastag', 'das tak', 'dus tak', 'dust tak', 'दस्तक'];

/** Mishearings that are also ordinary English: only a command when said on their own. */
const RISKY_WAKE = ['the stuck', 'dust duck'];

/** Words that may come before a risky mishearing without making it conversation. */
const FILLERS = new Set(['okay', 'ok', 'so', 'and', 'haan', 'ji']);

const SUFFIXES: readonly (readonly [string, Command])[] = [
  ['done', 'dastak_done'],
  ['revisit', 'dastak_revisit'],
  ['re visit', 'dastak_revisit'],
  ['revisits', 'dastak_revisit'],
  ['re visits', 'dastak_revisit'],
  ['revisited', 'dastak_revisit'],
  ['re visited', 'dastak_revisit'],
  ['new house', 'dastak_new_house'],
  ['newhouse', 'dastak_new_house'],
  ['skip', 'dastak_skip'],
  ['confirm', 'dastak_confirm'],
  ['confirmed', 'dastak_confirm'],
  ['conform', 'dastak_confirm'],
  ['cancel', 'dastak_cancel'],
  ['cancelled', 'dastak_cancel'],
  ['canceled', 'dastak_cancel'],
];

// ---------------------------------------------------------------------------

export type Part = { text: string } | { command: Command };

interface Word {
  text: string;
  start: number;
  end: number;
}

const wordsOf = (segment: string): Word[] =>
  Array.from(segment.matchAll(/[\p{L}\p{M}\p{N}']+/gu), (match) => ({
    text: match[0].toLowerCase(),
    start: match.index,
    end: match.index + match[0].length,
  }));

/** Number of words `phrase` takes up at `from`, or 0 if it is not there. */
function length(words: Word[], from: number, phrase: string): number {
  const wanted = phrase.split(' ');
  return wanted.every((word, i) => words[from + i]?.text === word) ? wanted.length : 0;
}

function commandAt(words: Word[], from: number): { command: Command; count: number } | null {
  for (const risky of [false, true]) {
    for (const wake of risky ? RISKY_WAKE : WAKE) {
      const woke = length(words, from, wake);
      if (!woke) continue;
      let command: Command = 'dastak';
      let count = woke;
      for (const [suffix, result] of SUFFIXES) {
        const more = length(words, from + woke, suffix);
        if (!more) continue;
        command = result;
        count = woke + more;
        break;
      }
      const alone =
        from + count === words.length && words.slice(0, from).every((word) => FILLERS.has(word.text));
      if (risky && !alone) continue;
      return { command, count };
    }
  }
  return null;
}

/** Trailing punctuation belongs to the command; leading to the words before it. */
const tidy = (text: string) => {
  const trimmed = text.replace(/^[\s.,!?;:…-]+/u, '').replace(/\s+/g, ' ').trim();
  return /[\p{L}\p{N}]/u.test(trimmed) ? trimmed : '';
};

/** The segment in spoken order: the words to keep, and the commands between them. */
export function parseSegment(segment: string): Part[] {
  const words = wordsOf(segment);
  const parts: Part[] = [];
  let kept = 0;
  const keep = (end: number) => {
    const text = tidy(segment.slice(kept, end));
    if (text) parts.push({ text });
  };
  for (let i = 0; i < words.length; ) {
    const found = commandAt(words, i);
    if (!found) {
      i++;
      continue;
    }
    keep(words[i]!.start);
    parts.push({ command: found.command });
    kept = words[i + found.count - 1]!.end;
    i += found.count;
  }
  keep(segment.length);
  return parts;
}

export const findCommands = (segment: string): Command[] =>
  parseSegment(segment).flatMap((part) => ('command' in part ? [part.command] : []));

export const stripCommands = (segment: string): string =>
  parseSegment(segment)
    .flatMap((part) => ('text' in part ? [part.text] : []))
    .join(' ');
