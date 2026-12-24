/** The tabs of the assistant page and how the keyboard moves between them. */
export const TABS = ["reports", "create"];

/** The tab a key leads to from the one in focus; undefined for a key that does not move. */
export const tabForKey = (key, from) => {
  const index = TABS.indexOf(from);
  const steps = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: TABS.length - 1 };
  return key in steps ? TABS[(steps[key] + TABS.length) % TABS.length] : undefined;
};
