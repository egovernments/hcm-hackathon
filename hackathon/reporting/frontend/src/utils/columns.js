/** Return a copy of `items` with the one at `from` moved to `to`. */
export const move = (items, from, to) => {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/** Apply a new set of ticked columns: keep the current order and add new ones at the end. */
export const mergeColumns = (current, ticked) => [
  ...current.filter((key) => ticked.includes(key)),
  ...ticked.filter((key) => !current.includes(key)),
];
