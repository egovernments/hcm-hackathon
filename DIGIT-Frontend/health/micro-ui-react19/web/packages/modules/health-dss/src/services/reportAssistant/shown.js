/** What the assistant showed a user before, so that it does not say or offer the same again and again. Codes only. */

const KEPT = 40;

/**
 * The `count` items shown least recently, those never shown first. Equals keep the order they come in, so an
 * order the service gives stays. `history` holds the codes shown, the latest last.
 */
export const nextShown = (items, history, count, codeOf = (item) => item.key) =>
  items
    .map((item) => ({ item, last: history.lastIndexOf(codeOf(item)) }))
    .sort((one, other) => one.last - other.last)
    .slice(0, count)
    .map(({ item }) => item);

/** The items in their own order, with the one told last at the end: the same is not said twice in a row. */
export const notLast = (items, history, codeOf) => {
  const last = [...history].reverse().find((code) => items.some((item) => codeOf(item) === code));
  if (last === undefined) return items;
  return [...items.filter((item) => codeOf(item) !== last), ...items.filter((item) => codeOf(item) === last)];
};

/** `about` is a template's code, or FINDINGS, which the page and the chat share. */
export const FINDINGS = "FINDINGS";
export const historyKey = (userId, contextId, about) => `HCM_RA_SHOWN_${userId}_${contextId}_${about}`;

export const loadShown = (key) => {
  try {
    const codes = JSON.parse(localStorage.getItem(key));
    return Array.isArray(codes) ? codes : [];
  } catch {
    return [];
  }
};

export const noteShown = (key, codes) => {
  try {
    localStorage.setItem(key, JSON.stringify([...loadShown(key).filter((code) => !codes.includes(code)), ...codes].slice(-KEPT)));
  } catch {
    // A browser that keeps nothing only shows things again.
  }
};
