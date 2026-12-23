/**
 * Which recognised words are trusted enough to reach the transcript, and so
 * the brain. Words guessed in room noise ("Fever.", "Dose.") come alone, one
 * or two at a time; real speech at a doorstep comes in sentences.
 */

/** A recognised word and the recogniser's log probability for it (0 is certain). */
export interface ScoredWord {
  text: string;
  logprob?: number;
}

/** Text this short, with nothing around it, needs every word to be confident. */
export const SHORT_WORDS = 2;

/**
 * Clear synthetic speech scored -0.3 to -0.75 a word in a live test on
 * 23 Dec 2026; -1 is a probability of about 0.37. Tune from phone recordings.
 */
export const MIN_LOGPROB = -1;

export const wordCount = (text: string): number => text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;

/** Every word scored, and none below MIN_LOGPROB. No scores at all is not confident. */
export function confident(words: readonly ScoredWord[] | undefined): boolean {
  return (
    !!words?.length &&
    words.every((word) => typeof word.logprob === 'number' && word.logprob >= MIN_LOGPROB)
  );
}

/** Text from a committed segment is kept unless it is short and not confidently heard. */
export const trustCommitted = (text: string, words: readonly ScoredWord[] | undefined): boolean =>
  wordCount(text) > SHORT_WORDS || confident(words);

/**
 * Text that was never committed, left over when the line dropped, has no
 * scores. The recogniser repeats its last guess while the room is quiet, so a
 * lone "Fever." can sit there for minutes; only a real stretch of speech is kept.
 */
export const trustUncommitted = (text: string): boolean => wordCount(text) > SHORT_WORDS;
