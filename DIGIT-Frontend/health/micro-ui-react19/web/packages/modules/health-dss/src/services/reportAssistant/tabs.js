/** The tabs of the assistant page and how the keyboard moves between them. */
export const TABS = ["reports", "create"];
export const LIVE_TABS = [...TABS, "yours", "team"];

/** The tab that shows a template. One of an unknown visibility stays in sight beside the default reports. */
export const tabOfTemplate = ({ visibility }) => {
  if (visibility === "USER") return "yours";
  return visibility === "TEAM" ? "team" : "create";
};

/** The tab a key leads to from the one in focus; undefined for a key that does not move. */
export const tabForKey = (key, from, tabs = TABS) => {
  const index = tabs.indexOf(from);
  const steps = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 };
  return key in steps ? tabs[(steps[key] + tabs.length) % tabs.length] : undefined;
};
