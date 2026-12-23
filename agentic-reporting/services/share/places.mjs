// Reading places in full. The data service gives at most 500 at once, so a longer list is asked for piece by piece: all of it, or an error.
import { LEVELS, LEVEL_NAMES, Refusal, placeLabel } from "./policy.mjs";

export const down = (why) => Object.assign(new Refusal(502, "DATA_DOWN", "We cannot reach the data right now. Your report is safe."), { transient: true, why });

/** "Zemebodor|Belepim" -> state is Zemebodor and LGA is Belepim. Every query must accept all of them. */
export const areaFilters = (path) => path.split("|").map((value, i) => ({ dimension: LEVELS[i], op: "eq", value }));

export const MOST = 500; // places in one answer, at most
/** The data service gives the first 500 and doesn't say that there were more, so a full answer counts as a cut one. */
const isFull = (data) => Boolean(data.truncated) || new Set(data.rows.map((x) => x.group)).size >= MOST;
export const refused = (r) => new Refusal(422, "QUERY", `The data service refused a part of this report: ${r?.error ?? "no answer"}`);
/** Why there is no answer: the data can't be read just now (worth another try), or this question isn't allowed or possible. */
export const unread = (r) => ["unreachable", "timeout", "failed"].includes(r?.kind) ? down(r.error) : refused(r);
const tooMany = () => new Refusal(422, "TOO_MANY_PLACES", "There are too many places to read them all.");

/** The sentence for a list of places that ends above some level. */
export const placesCut = (whole) => `Not every place is listed: ${["states", "districts", "wards", "health facilities", "communities"].slice(whole).join(", ").replace(/, ([^,]*)$/, " and $1")} couldn't be read in full.`;

/** `ask` is one person's way to the data service, so these read what that person may see. */
export function makePlaces(ask) {
  /**
   * Every row of a breakdown by place, `r` being its first answer. When that one is full, the same is asked for each place one level down.
   * Never a part of the rows: it is all of them, or an error.
   */
  async function everyRow(q, reach, r, depth = reach === "*" ? 0 : reach.split("|").length) {
    if (!r?.ok) throw unread(r);
    if (!isFull(r.data)) return r.data.rows;
    const dimension = LEVELS[depth], { by, measures, ...one } = q, out = [];
    if (LEVELS.indexOf(q.dimension) <= depth) throw tooMany();
    const { parts } = await ask({ parts: { ...one, dimension } }); if (!parts?.ok) throw unread(parts);
    if (isFull(parts.data) || parts.data.rows.some((x) => !x.group || x.group === "(none)")) throw tooMany(); // no filter finds a place without a name
    const each = parts.data.rows.map((x) => ({ ...q, filters: [...(q.filters ?? []), { dimension, op: "eq", value: x.group }] })), got = await ask(Object.fromEntries(each.map((x, i) => [`p${i}`, x])));
    for (const [i, x] of each.entries()) out.push(...await everyRow(x, reach, got[`p${i}`], depth + 1));
    return out;
  }
  /** `dimensions`: the ones this person may ask for. A list that ends early has `cut`: how many levels are whole. */
  async function readPlaces(dimensions) {
    const out = [];
    const deep = LEVELS.slice(0, [...LEVELS, null].findIndex((l) => !dimensions.has(l))); // as deep as this person may look
    const listOf = (dimension, more) => ({ kind: "breakdown", dimension, ...more, measure: "records", limit: MOST, sortBy: "group", sort: "asc" }), whole = deep.map((l, i) => listOf(l, i ? { by: LEVELS[i - 1] } : {}));
    const got = await ask(Object.fromEntries(deep.map((l, i) => [l, whole[i]])));
    let above = new Map([["", [""]]]); // name -> the paths of every place of that name, one level up
    try {
      for (const [i, l] of deep.entries()) {
        const found = new Set(), add = (up, name) => name && found.add(up ? `${up}|${name}` : name);
        for (const { group, series } of await everyRow(whole[i], "*", got[l])) { const up = above.get(i ? series : "") ?? []; if (up.length === 1) add(up[0], group); }
        // Two places above share a name, so the name doesn't say which one a place is in: asked for each of them.
        const twice = [...above.values()].filter((x) => x.length > 1).flat(), each = twice.map((code) => listOf(l, { filters: areaFilters(code) })), own = twice.length ? await ask(Object.fromEntries(each.map((q, j) => [`t${j}`, q]))) : {};
        for (const [j, code] of twice.entries()) for (const { group } of await everyRow(each[j], code, own[`t${j}`])) add(code, group);
        above = new Map(); // only now is this level whole
        for (const code of found) { const name = code.split("|").at(-1); above.set(name, [...above.get(name) ?? [], code]); out.push({ code, label: placeLabel(code), name, level: LEVEL_NAMES[i] }); }
        out.whole = i + 1;
      }
    } catch (e) { if (!(e instanceof Refusal)) throw e; out.cut = out.whole ?? 0; }
    delete out.whole; out.sort((a, b) => a.code.localeCompare(b.code));
    return out;
  }
  return { everyRow, readPlaces };
}
