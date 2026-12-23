// The browser offers a few guesses at what was said. A guess with a real name from the calendar beats a likelier one without.
const plain = (text) => ` ${text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

export function bestGuess(guesses, names) {
  const known = names.map(plain).filter((n) => n.trim());
  return guesses.find((g) => known.some((n) => plain(g).includes(n))) ?? guesses[0] ?? '';
}
