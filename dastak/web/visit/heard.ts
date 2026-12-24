/**
 * The two things "Dastak skip" needs from free speech: why the door was
 * skipped, and who the head of household is. Pattern matching, English only;
 * when it finds nothing the earphone asks.
 */

export type SkipReason = 'closed' | 'refused';

const REFUSED =
  /\b(refus\w*|declin\w*|don'?t want|do(es)? not want|doesn'?t want|not interested|won'?t (take|let)|go away|(sent|turned) (us|me) away|nahi chahiye)\b/i;
const CLOSED =
  /\b(closed|locked|lock|nobody|no[ -]one|not (at )?home|not there|no answer|away|empty|shut|shifted|moved|out of (town|station)|gone)\b/i;

const plain = (text: string) => text.replace(/’/g, "'");

export function reasonIn(text: string): SkipReason | null {
  const said = plain(text);
  if (REFUSED.test(said)) return 'refused';
  return CLOSED.test(said) ? 'closed' : null;
}

/** A capitalised word, or one in a script without capitals. */
const WORD = String.raw`[\p{Lu}\p{Lo}][\p{L}\p{M}'-]*`;
const HONORIFIC = String.raw`(?:(?:Mr|Mrs|Ms|Shri|Smt|Sri)\.? )?`;
const NAME = `(${HONORIFIC}${WORD}(?: ${WORD}){0,2})`;

const NAMED: readonly RegExp[] = [
  new RegExp(
    String.raw`\b[Hh]ead(?:'s name| of (?:the |this )?(?:house(?:hold)?|family|home))?,? (?:is|'s) ${NAME}`,
    'u',
  ),
  new RegExp(String.raw`${NAME} is the head\b`, 'u'),
  new RegExp(String.raw`\b[Tt]he (${WORD}) (?:family|household)\b`, 'u'),
  new RegExp(String.raw`\b((?:Mr|Mrs|Shri|Smt)\.? ${WORD}(?: ${WORD}){0,2})`, 'u'),
];

const NOT_NAMES = new Set(
  (
    'he she it they we i you this that there here who what the a an and but so is are ' +
    'no not yes nobody at in out away home head closed locked family household dastak'
  ).split(' '),
);

const HONORIFIC_AT_START = /^(?:mr|mrs|ms|shri|smt|sri)\b\.?\s*/i;

function tidyName(found: string): string {
  const kept: string[] = [];
  for (const word of found.replace(HONORIFIC_AT_START, '').split(' ')) {
    if (NOT_NAMES.has(word.toLowerCase())) break;
    kept.push(word);
  }
  return kept.join(' ');
}

/** The head of household's name if the words clearly give one, else ''. */
export function headNameIn(text: string): string {
  const said = plain(text);
  for (const pattern of NAMED) {
    for (const match of said.matchAll(new RegExp(pattern, 'gu'))) {
      const name = tidyName(match[1] ?? '');
      if (name) return name;
    }
  }
  return '';
}

/** The reply to "Say the head of household's name". '' means they do not know. */
export function headNameFromReply(reply: string): string {
  const named = headNameIn(reply);
  if (named) return named;
  const said = plain(reply);
  if (/\b(don'?t know|do not know|not sure|no idea|unknown)\b/i.test(said)) return '';
  return said
    .replace(/^\W*(?:(?:it'?s|it is|that'?s|(?:his|her|their|the) name is|name is)\s+)?/i, '')
    .replace(HONORIFIC_AT_START, '')
    .replace(/[\s.,!?;:]+$/u, '')
    .slice(0, 60);
}
