// What the data service says about a question, cut to who asks. Whoever may not see the query gets only the fields named here: a field the
// service adds later (as `native`, which repeats the SQL) stays out until somebody puts it on this list.
const PLAIN = ["ok", "code", "error", "key", "entities", "approximate"];
export const explained = (who, x) => who.sql ? x : Object.fromEntries(PLAIN.filter((k) => x?.[k] !== undefined).map((k) => [k, x[k]]));
