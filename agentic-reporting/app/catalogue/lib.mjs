// Shared by build.mjs and validate.mjs: talks to the data API.
import { fixedNow, stopFor } from "./settings.mjs";
export const base = process.env.LENS_URL ?? `${process.env.OPEN_DATA_URL ?? "http://127.0.0.1:8510"}/api/campaign`;
export const NOW = fixedNow(new URL("../lenspack.yaml", import.meta.url), undefined, stopFor("The catalogue tool"));

const get = async (url) => {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (r.status === 429 || r.status >= 500) {
        if (i < 80) { await new Promise((f) => setTimeout(f, Math.min(2000, 150 * (i + 1)))); continue; }
        // Busy is not "refused": stop rather than mark a working query as not working.
        throw Object.assign(new Error(`still ${r.status} after 80 tries: ${(await r.text()).slice(0, 120)}`), { final: true });
      }
      return r;
    } catch (e) {
      if (e.final || i >= 3) throw new Error(`cannot reach ${url.toString().slice(0, 80)}: ${e.message}`, { cause: e });
      await new Promise((f) => setTimeout(f, 1000 * (i + 1)));
    }
  }
};

export async function getPack() {
  const j = await (await get(base)).json();
  const map = (a) => new Map(a.map((x) => [x.key, x]));
  return { board: j.boards[0].id, entities: map(j.catalogue.entities), dimensions: map(j.catalogue.dimensions), measures: map(j.catalogue.measures) };
}

// The server runs one export at a time per person, and without sign-in everyone is the same person. So queue ours.
let last = Promise.resolve();
const queued = (fn) => { const p = last.then(fn, fn); last = p.catch(() => {}); return p; };

let board;
/** Runs a query for real. { ok, rows, header, first, error } */
export async function run(query) {
  board ??= (await getPack()).board;
  const u = new URL(`${base}/${board}/export`);
  u.searchParams.set("q", JSON.stringify(query));
  u.searchParams.set("now", NOW);
  u.searchParams.set("format", "csv");
  const [r, body] = await queued(async () => { const r = await get(u); return [r, (await r.text()).replace(/^\uFEFF/, "").trimEnd()]; });
  if (!r.ok) { let error = body; try { error = JSON.parse(body).error; } catch {} return { ok: false, rows: 0, error: `${r.status} ${error}` }; }
  const lines = body.split("\n");
  return { ok: true, rows: lines.length - 1, header: lines[0], first: lines[1], lines: lines.slice(1) };
}

/** Asks whether a query would be accepted, without running it. */
export async function explain(query) {
  const u = new URL(`${base}/explain`);
  u.searchParams.set("q", JSON.stringify(query));
  const r = await get(u);
  try { return await r.json(); } catch { return { ok: false, error: `${r.status}` }; }
}

export async function pool(items, fn, size = 4) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

// The first campaign of each type, read from the data. LENS_CAMPAIGN picks another one.
let campaigns;
const campaignOf = async (type) => {
  if (process.env.LENS_CAMPAIGN) return process.env.LENS_CAMPAIGN;
  campaigns ??= run({ kind: "breakdown", dimension: "campaign_type", measure: "records", by: "campaign", limit: 50 }).then((r) => {
    if (!r.ok) throw new Error(`cannot list campaigns: ${r.error}`);
    return r.lines.map((l) => (l.match(/("([^"]|"")*"|[^,]+)/g) ?? []).map((v) => v.replace(/^"|"$/g, "")));
  });
  const hit = (await campaigns).find(([t]) => t === type);
  if (!hit) throw new Error(`no campaign of type ${type} in the data`);
  return hit[1];
};
/** The dimension to use for "only this campaign" on a query, or null when it cannot be narrowed to one campaign. */
export async function campaignFilterOf(query) {
  for (const dimension of ["campaign", "area_campaign"]) if ((await explain({ ...query, filters: [...(query.filters ?? []), { dimension, op: "eq", value: "x" }] })).ok) return dimension;
  return null;
}
/** The filters for a replayed day. replay is "day", "to date" or "cycle": see source/daily-report.mjs. */
export function replayFilters(replay, at) {
  if (!replay || !at) return [];
  const eq = (dimension) => ({ dimension, op: "eq", value: at[dimension] });
  if (replay === "cycle") return [eq("cycle")];
  if (replay === "day") return [eq("cycle"), eq("campaign_day")];
  const upTo = Array.from({ length: Number(at.campaign_day.slice(4)) }, (_, i) => `Day ${String(i + 1).padStart(2, "0")}`);
  return [eq("cycle"), { dimension: "campaign_day", op: "in", value: upTo }];
}

const plainName = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Names that would show one place as two, and names that say nothing. Returns sentences. */
export function placeProblems(names) {
  const seen = new Map(), out = [];
  for (const name of new Set(names)) {
    const k = plainName(name);
    if (["", "unknown", "null", "n a", "na", "none"].includes(k)) out.push(`"${name}" is not a place: say "Place not recorded"`);
    else if (seen.has(k)) out.push(`"${seen.get(k)}" and "${name}" are one place`);
    else seen.set(k, name);
  }
  return out;
}

/** Runs a query once for each campaign type it claims to work for. Fails when one gives nothing, or a headline number is empty. */
export async function runFor(query, types, filter, { replay, days, mayBeEmpty } = {}) {
  if (!filter) return run(query).then((r) => (r.ok && !r.rows ? { ...r, ok: false, error: "no rows" } : r));
  for (const type of types) {
    const r = await run({ ...query, filters: [...(query.filters ?? []), ...replayFilters(replay, days?.[type]), { dimension: filter, op: "eq", value: await campaignOf(type) }] });
    if (!r.ok) return r;
    if (!r.rows && !mayBeEmpty) return { ...r, ok: false, error: `no rows for ${type}` };
    if (query.kind === "value" && /^("")?(,|$)/.test(r.first)) return { ...r, ok: false, error: `empty for ${type}` };
  }
  return { ok: true };
}

/** A catalogue as text, one entry on each line: small, and a changed entry shows as one changed line. */
export const asText = (c) => `{\n${Object.entries(c).map(([k, v]) => `${JSON.stringify(k)}: ${Array.isArray(v) ? `[\n${v.map((x) => JSON.stringify(x)).join(",\n")}\n]` : JSON.stringify(v)}`).join(",\n")}\n}\n`;
