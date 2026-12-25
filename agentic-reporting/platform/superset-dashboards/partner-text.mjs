// What partners read as the explanation of a saved measure: the pack's own, as far as it says what the figure is in measures they have.
// The two cuts go by wording. If a new wording in the pack doesn't fit them, this stops, and somebody agrees a text.
/** `closed`: the names of all measures that aren't in the partners' set. */
export function partnerText(key, hint, closed) {
  const text = hint?.replace(/ Empty means [^.]*\.$/, "").replace(/; see [^.;]+\.$/, ".") ?? null; if (!text) return null;
  const named = closed.find((name) => new RegExp(`(?<![\\w])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`).test(text));
  if (/\bempty\b/i.test(text) || named) throw new Error(`The explanation of "${key}" can't go to partners: it ${named ? `names "${named}", which isn't in their set` : "says more than what the figure is"}. Agree a wording with the access owner.`);
  return text;
}
