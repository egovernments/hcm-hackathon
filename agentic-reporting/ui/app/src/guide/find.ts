// One way to find things by words, for Data's search and for Ask's. Everyday words lead to the same plain word on both sides:
// "ran out" and "Days without stock" both hold "stockout". No model, no network.
export const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9+ ]+/g, " ").replace(/\s+/g, " ").trim();
/** The plain word, and the ways people say it (English, then French). Longer ways first. */
const SAID: [string, string][] = [
  ["stockout", "(?:ran|run|runs|running) out(?: of (?:stock|medicines?|drugs|nets))?|out of (?:stock|medicines?|drugs|nets)|(?:no|without|zero) stock|nothing left(?: to give)?|stock ?outs?|shortages?|ruptures?(?: de stock)?|stock epuise"],
  ["migrated", "moved(?: away)?|migrat(?:ed|ion|es?)|relocated|demenages?"],
  ["absent", "(?:not|nobody|no one|away from|not at) (?:at )?home|away|absen(?:t|ts|te|tes|ce|ces|tees?)"],
  ["refused", "sa(?:id|y|ys|ying) no|refus(?:e|es|ed|al|als|ing|ee|ees|er)?|reject(?:s|ed|ion|ions|ing)?|declin(?:e|es|ed|ing)|unwilling"],
  ["effects", "side ?effects?|adverse(?: (?:events?|reactions?))?|reactions?|effets?(?: secondaires?| indesirables?)?"],
  ["sync", "synch?(?:s|ed|ing|ro|ronis\\w*)?|upload(?:s|ed|ing)?|offline"],
  ["nets", "(?:mosquito|bed) ?nets?|nets?|itns?|llins?|moustiquaires?"],
  ["referred", "referr(?:al|als|ed|ing)|sent (?:for care|to (?:the )?(?:clinic|hospital))|hospitals?|orient(?:ations?|es?|ees?)"],
  ["ineligible", "not eligible|ineligib(?:le|ility|les)|too (?:young|old|sick)|non eligibles?"],
  ["died", "deaths?|dead|died|deced(?:es?|ees?)|morts?"],
  ["vomited", "vomit(?:s|ed|ing)?|spat out|threw up|vomi(?:s|ssements?)?"],
  ["missed", "miss(?:ed|ing people)|left (?:out|behind)|never (?:visited|reached)|not (?:visited|reached)|unvisited|unreached|skipped|manques?|oublies?"],
  ["incomplete", "missing|blank|incomplete"],
  ["duplicates", "duplicat(?:e|es|ed|ion)|twice|double(?:s|d)?|doublons?"],
  ["distributors", "distributors?|cdds?|field ?workers?|health workers?|volunteers?|distributeurs?|agents?"],
  ["households", "households?|homes?|houses?|famil(?:y|ies)|menages?|foyers?"],
  ["children", "child(?:ren)?|kids?|under fives?|enfants?"],
  ["medicine", "medicines?|drugs?|pills?|tablets?|doses?|spaq|medicaments?"],
];
const RULES = SAID.map(([to, re]) => [new RegExp(`\\b(?:${re})\\b`, "g"), to] as const);
/** The text with each everyday way of saying something put as its plain word. */
export const plainly = (t: string) => RULES.reduce((a, [re, to]) => a.replace(re, to), norm(t));
export const stem = (w: string) => w.length > 4 ? w.replace(/(ies)$/, "y").replace(/(ing|ed|es|s)$/, "") : w;
const SMALL = new Set("a an the of in on at to for by is are was were be how many much what which who where when why did do does we our us i my me show tell give and or with from per each all any this that people were le la les de des du un une et en par pour combien quel quelle quels quelles ou qui dans sur".split(" "));
const parts = (t: string) => plainly(t).split(" ").filter(Boolean);
/** Every word a text can be found by: its own, and the plain ones. A "missing" field is a gap in a record, never a missed child. */
export const wordsOf = (t: string) => [...new Set([...parts(t), ...norm(t).split(" ").filter((w) => !/^(missing|blank)$/.test(w))])];
/** How well a thing fits what was typed: 0 is not at all, 1 is every word. The last word may still be half typed. */
export function fit(q: string, text: string): number {
  const all = parts(q), w = all.filter((x) => !SMALL.has(x)), l = w.length ? w : all; if (!l.length) return 0;
  const hs = wordsOf(text);
  return l.filter((x) => hs.some((h) => h === x || (x.length > 2 && h.startsWith(x)) || (x.length > 3 && stem(h) === stem(x)))).length / l.length;
}
/** The things that fit every word; if there are none, those that fit the most words. A name counts before a description. */
export function find<T>(q: string, l: T[], name: (x: T) => string, more: (x: T) => string): { x: T; n: number }[] {
  const got = l.map((x) => ({ x, n: fit(q, name(x) + " " + more(x)), a: fit(q, name(x)) })).filter((r) => r.n > 0), top = Math.max(0, ...got.map((r) => r.n));
  return top < .5 ? [] : got.filter((r) => r.n >= top - 1e-9).sort((a, b) => b.a - a.a);
}
