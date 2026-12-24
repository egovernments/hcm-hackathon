/** The tabs of the assistant page and how the keyboard moves between them. */
export const TABS = ["reports", "create"];

/** The tab a key leads to from the one in focus; undefined for a key that does not move. */
export const tabForKey = (key, from, tabs = TABS) => {
  const index = tabs.indexOf(from);
  const steps = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 };
  return key in steps ? tabs[(steps[key] + tabs.length) % tabs.length] : undefined;
};
