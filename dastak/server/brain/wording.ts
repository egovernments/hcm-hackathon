/**
 * Builds spoken lines from the fixed wording in the SOP file. The only text
 * from the AI that can reach a line is a person's name, and only if it looks
 * like one.
 */

import type { SpokenLines } from './config';

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen',
  'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const ORDINALS = [
  'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth',
];

export function numberWord(n: number): string {
  if (n >= 0 && n < 20) return ONES[n] ?? String(n);
  if (n >= 20 && n < 100) {
    const unit = n % 10;
    return `${TENS[Math.floor(n / 10)]}${unit ? ` ${ONES[unit]}` : ''}`;
  }
  return String(n);
}

export function ordinalWord(n: number): string {
  return ORDINALS[n - 1] ?? 'next';
}

const NOT_A_NAME = /\b(give|dose|doses|medicine|tablets?|fever|sick|spaq)\b/i;

/** The name if it is safe to read aloud as a name, else "". */
export function safeName(name: string): string {
  const n = name.trim().replace(/\s+/g, ' ');
  // Latin letters only: a name in another script is never read aloud.
  if (!/^\p{Script=Latin}[\p{Script=Latin} .'’-]{0,39}$/u.test(n)) return '';
  if (n.split(' ').length > 3 || NOT_A_NAME.test(n)) return '';
  return n;
}

export function joinNames(names: string[], fallback = 'the child'): string {
  const safe = names.map(safeName).filter(Boolean);
  if (safe.length === 0 || safe.length < names.length) return fallback;
  if (safe.length === 1) return safe[0]!;
  return `${safe.slice(0, -1).join(', ')} and ${safe[safe.length - 1]}`;
}

export function pronouns(gender: string | null | undefined) {
  if (gender === 'MALE') return { he: 'he', them: 'him' };
  if (gender === 'FEMALE') return { he: 'she', them: 'her' };
  return { he: null, them: 'them' };
}

export function capitalise(line: string): string {
  return line.charAt(0).toUpperCase() + line.slice(1);
}

export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);
}

export interface SummaryCounts {
  members: number;
  dosed: number;
  refused: boolean;
  referred: number;
  absent: number;
}

export function allGoodSummary(lines: SpokenLines, c: SummaryCounts): string {
  const s = lines.summary;
  const counted = (n: number, one: { spoken: string }, many: { spoken: string }) =>
    n === 1 ? one.spoken : fill(many.spoken, { count: numberWord(n) });

  const parts = [
    counted(c.members, s.memberOne, s.membersMany),
    c.dosed === 0 ? s.dosedNone.spoken : counted(c.dosed, s.dosedOne, s.dosedMany),
  ];
  if (c.refused) parts.push(s.refused.spoken);
  if (c.referred) parts.push(counted(c.referred, s.referredOne, s.referredMany));
  if (c.absent) parts.push(counted(c.absent, s.absentOne, s.absentMany));

  return `${s.allGood.spoken} ${capitalise(parts.join(', '))}. ${s.confirm.spoken}`;
}

/**
 * Said after a batch of reminders when `count` more are still to be read: with
 * something to fix, that more follow; otherwise, in place of "All good", that
 * "Dastak done" reads them and "Dastak confirm" saves.
 */
export function moreRemindersLine(lines: SpokenLines, count: number, confirmable: boolean): string {
  const s = lines.summary;
  const [one, many] = confirmable ? [s.moreOrConfirmOne, s.moreOrConfirmMany] : [s.moreOne, s.moreMany];
  return count === 1 ? one.spoken : capitalise(fill(many.spoken, { count: numberWord(count) }));
}

export function fixCountLine(lines: SpokenLines, count: number): string {
  const s = lines.summary;
  return count === 1
    ? s.fixOne.spoken
    : capitalise(fill(s.fixMany.spoken, { count: numberWord(count) }));
}
