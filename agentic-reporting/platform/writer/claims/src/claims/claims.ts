/* The numbers in brackets below are the numbers of the rules. */
/* Checks written words against a report's own numbers, by fixed rules. No AI, no page, no network: give it text and
   the report's figures, get back what matched and what didn't. The editor uses it now; chat can use it later. */
export type Figure = {
  part: string; partTitle: string; measure: string; label: string; value: number; percent: boolean; shown: string;
  /** The row it stands on ("Yarori"), empty for a figure about the whole report. */ place: string;
  /** Set when it covers only part of the campaign ("cycle 2", "the latest day"). */ period?: string;
  /** A share of a target, so 100% means the target was reached. */ ofTarget?: boolean;
  headline?: boolean;
  /** What sort of place it is, as people say it ("District", "Ward", "Health facility"), so "3 of 9 districts" can be counted. Set it only when every place of that sort is here, never for a "top 12". */ kind?: string;
  /** The place it lies in ("Kelodor" for a ward there), so a sentence may name both. */ within?: string;
};
export type Trend = { part: string; partTitle: string; measure: string; label: string; from: Figure; to: Figure; lowIsGood?: boolean };
export type Spread = { measure: string; lowIsGood?: boolean; part: string; label: string; by: string; low: Figure; high: Figure; adds: boolean };
export type Facts = { /** Names of the area the whole report is about. */ area?: string[]; figures: Figure[]; trends: Trend[]; spreads: Spread[]; /** Status limits a writer may quote, as shares. */ lines: number[]; /** A part shows reasons, so words about causes can be checked by a reader. */ reasons?: boolean; /** The issues log, when the report has one. */ issues?: { open: number; done: number } };
export type Fix = { start: number; end: number; text: string };
export type Issue = { kind: "number" | "place" | "measure" | "target" | "direction" | "period" | "rank" | "band" | "cutoff" | "compare" | "name" | "unknown" | "cause" | "missing"; start: number; end: number; said: string; why: string; fix?: Fix };
export type Match = { start: number; end: number; figure: Figure };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const has = (t: string, w: string) => !!w && new RegExp(`(^|[^\\p{L}\\p{N}])${esc(w)}($|[^\\p{L}\\p{N}])`, "iu").test(t);
const at = (f: Figure) => f.place ? ` for ${f.place}` : f.period ? ` for ${f.period}` : "";
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*";
/* Numbers that name or date something, and so don't claim anything. */
const BEFORE = new RegExp(`(?:\\b(?:cycle|day|days|week|phase|round|version|part|page|step|section|smc|irs|${MONTH}|next|first|last|lowest|highest|top|worst|best|other|within|nets?)(?: (?:and|to|or) \\d+| of)?\\s*|\\bday \\d+ of |[\\p{L}]-?|\\d[:/.-]|#)$`, "iu");
const AFTER = new RegExp(`^(?:st|nd|rd|th)\\b|^\\s?(?:to|and|until|–|-)\\s?\\d{1,2} ${MONTH}\\b|^[:/-]\\d|^\\s*(?:${MONTH}\\b|(?:minutes?|hours?|days?|weeks?|months?|years?|km|metres?|meters?|m)\\b)`, "i");

type Num = { start: number; end: number; said: string; value: number; percent: boolean; dec: number; points: boolean};
export function numbersIn(text: string): Num[] {
  const out: Num[] = [];
  for (const m of text.matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g)) {
    let end = m.index + m[0].length; const start = m.index, pre = text.slice(Math.max(0, start - 28), start), raw = text.slice(end, end + 24), value = +m[0].replace(/,/g, "");
    const pc = /^\s?(?:%|per ?cent\b)/i.exec(raw), points = /^\s?(?:percentage )?(?:points?|pp)\b/i.test(raw); if (pc) end += pc[0].length;
    const lineStart = !text.slice(text.lastIndexOf("\n", start - 1) + 1, start).trim();
    if (!pc && !points && (BEFORE.test(pre) || AFTER.test(raw) || (lineStart && /^[.)]\s/.test(raw)) || (/^(?:19|20)\d\d$/.test(m[0]) && !/\b(?:of|to|were|was|only|about)\s$/i.test(pre)))) continue;
    const whole = !m[0].includes(".");
    out.push({ start, end, said: text.slice(start, end), value, percent: !!pc, dec: whole ? 0 : m[0].split(".")[1].length, points });
  }
  for (const m of text.matchAll(new RegExp(`\\b(${WORDNUM})\\s?(?:%|per ?cent\\b)`, "gi"))) out.push({ start: m.index, end: m.index + m[0].length, said: m[0], value: wordValue(m[1]), percent: true, dec: 0, points: false });
  return out.sort((a, b) => a.start - b.start);
}
export function sentences(text: string): { start: number; end: number; t: string }[] {
  const out = []; let s = 0; const cut = /(?:[.!?](?=\s|$)|\n+|;)/g; let m;
  while ((m = cut.exec(text))) { const e = m.index + m[0].length; if (text.slice(s, e).trim()) out.push({ start: s, end: e, t: text.slice(s, e) }); s = e; }
  if (text.slice(s).trim()) out.push({ start: s, end: text.length, t: text.slice(s) }); return out;
}
const same = (n: Num, f: Figure) => {
  if (n.percent !== f.percent) return false;
  if (n.percent) return round(f.value * 100, n.dec) === n.value;
  return round(f.value, n.dec) === n.value;
};
const ends = (f: Figure, n: Num) => f.percent ? round(f.value * 100, n.dec).toFixed(n.dec) + "%" : f.shown;

export type Result = "agrees" | "contradicts" | "unchecked" | "plain";
/** One sentence and what the figures say about it. `loose` are the words nobody could tie to a figure. */
export type Verdict = { start: number; end: number; result: Result; loose: string[] };
export type Checked = { issues: Issue[]; matches: Match[]; sentences: Verdict[] };

/* ---------- words that make a claim ---------- */
const ONES = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" "), TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const WORDNUM = `(?:(?:${TENS.join("|")})(?:[- ](?:${ONES.slice(0, 9).join("|")}))?|(?:a |one )?hundred|${[...ONES].reverse().join("|")})`;
const wordValue = (w: string) => { const t = w.toLowerCase(); if (/hundred/.test(t)) return 100; return t.split(/[- ]/).reduce((n, x) => n + (ONES.includes(x) ? ONES.indexOf(x) + 1 : (TENS.indexOf(x) + 2) * 10), 0); };
const PLACES = "facilit|district|lgas?\\b|ward|communit|area|place|state|county|counties|centre|post|clinic|village|region|province";
/** The words people use for "how much of the target". */
const COVER = /\b(?:cover\w*|target\w*|treat\w*|reach\w*|achiev\w*|goals?|protected|vaccinated)\b/i;
/** Things a coverage figure says nothing about. */
const OTHER = /\b(?:refus\w*|absent\w*|died|deaths?|side effects?|stock\w*|sync\w*|duplicat\w*|referr\w*|enrol\w*|nets?|migrat\w*|ineligib\w*|regist\w*|households?|phones?|devices?|late|train\w*|supervis\w*|girls?|boys?|wom[ae]n|m[ae]n|gender|infants?|bab(?:y|ies)|fever|malaria|redos\w*|visits?|visited|doses?|tablets?|staff|distributors?|budget|costs?|errors?|mistakes?|problems?|issues?|complaints?|on time|on schedule|dropouts?|data quality)\b/gi;
const LOST = /\b(?:missed|miss|unreached|untreated|uncovered|left out|left behind|(?:not|never|n['’]t)(?: \w+)? (?:treated|reached|covered)|without treatment|went without)\b/i;
const CUES: RegExp[] = [
  /\b(?:every(?:one|body|where|thing)?|all|each|none|nobody|no one|no|always|never|entire(?:ly)?|whole|full(?:y)?|complete(?:ly|d)?|total(?:ly)?|universal(?:ly)?|without exception|any)\b/gi,
  /\b(?:most(?:ly)?|majority|minority|many|few(?:er)?|several|some|half|third|thirds|quarters?|dozens?|hundreds|thousands|millions?|a lot|lots|plenty|much|barely|hardly|nearly|almost|only|just|roughly|virtually|practically|(?:a )?(?:handful|fraction|bulk))\b/gi,
  /\b(?:double[ds]?|doubling|triple[ds]?|halved|twice|fold|times)\b/gi,
  /\b(?:more|less|better|worse|higher|lower|larger|smaller|bigger|greater|faster|slower|stronger|weaker|than|exceed\w*|surpass\w*|outperform\w*|beat|beats|beyond|past|above|below|under|over|ahead|behind|short of|equal|same|similar|different|differ\w*|gap|unlike|(?:up|down) (?:from|on|by|since)|(?:comes?|came|follows?) (?:next|second|third)|followed by|(?:wards|districts|facilities|cycles|areas|places|ones) (?:after|before|behind|around|next to) \w+|the (?:rest|others|remaining))\b/gi,
  /\b(?:best|worst|highest|lowest|top(?:ped|s)?|bottom|first place|last place|came (?:first|last)|leads?|led|leading|lag\w*|trail\w*|strongest|weakest|largest|smallest|biggest|fastest|slowest|greatest|least|record|unprecedented|outstanding)\b/gi,
  /\b(?:excellent|great|good|well|strong(?:ly)?|impressive\w*|success\w*|satisfactory|satisf\w*|remarkabl\w*|perfect\w*|ideal|smooth\w*|effective\w*|efficient\w*|poor(?:ly)?|bad(?:ly)?|weak(?:ly)?|terribl[ey]|disappoint\w*|unsatisfactory|fail\w*|worrying|alarming|concerning|critical|serious|significant\w*|substantial\w*|considerabl\w*|high(?:ly)?|low|moderate(?:ly)?|normal|acceptable|adequate|sufficient|enough|steady|steadily|stable|consistent\w*|uneven|even(?:ly)?|rapid\w*|sharp\w*|slight\w*|dramatic\w*|big|small|large|huge|tiny|fast|slow(?:ly)?)\b/gi,
  /\b(?:rose|risen|rising|increas\w*|grew|grown|growing|climb\w*|surg\w*|jump\w*|soar\w*|gain\w*|fell|fallen|falling|drop(?!-)\w*|declin\w*|decreas\w*|slid|slipp\w*|sank|shrank|plung\w*|dip(?:ped)?|went (?:up|down)|improv\w*|worsen\w*|deteriorat\w*|recover\w*|chang\w*|unchanged|flat|progress\w*|trend\w*)\b/gi,
  /\b(?:met|hit|miss(?:ed|ing)?|finished|on track|off track|resolved|closed|fixed|solved)\b/gi, OTHER,
];
/** Asks for something to be done. Its counts ("all wards", "two teams") are a plan, not a finding. */
const ACTION = /^\W*(?:\d+[.)]\s*)?(?:please |next,? |then,? |first,? |tomorrow,? )?(?:check|send|visit|call|review|ask|plan|repeat|follow|confirm|contact|keep|make|train|move|share|start|stop|go|bring|look|find|compare|update|report|remind|support|prioriti[sz]e|focus|continue|collect|count|recount|verify|investigate|supervise|restock|deliver|schedule|assign|return|revisit|use|give|hold|agree|discuss|sync|fix|prepare|arrange|monitor|ensure)\b|\b(?:should|must|needs? to|have to|has to|will|shall|plans? to|recommend\w*|let['’]?s|propose\w*)\b/i;
const ABOUT_REPORT = /^\W*(?:figures as of|they do(?:n['’]t| not) update)\b|^\W*(?:this|the|these) (?:report|page|table|map|chart|conclusion|summary|section|figures?|numbers?)s? (?:is|are|covers?|shows?|lists?|describes?|comes?|was|were|do(?:es)? not|don['’]t|doesn['’]t)\b/i;
const COMMON = new Set("the a an we our this that these those it its in on at by for from with of to and but or if as there here team teams children child people coverage day cycle after before between during while when where also however overall about around over under more most some all every each no none not only just nearly almost households visits records data supervisors staff what which who they their he she check send visit call review ask plan next then first please lga lgas gps smc sop itn irs figures phones round target second third last during because since until both neither either many few several half low moderate high one two three four five six seven eight nine ten in-depth treated treatment refusals refused stock better best worst synced issue issues sync better than unknown".split(" "));
const stem = (w: string) => w.toLowerCase().slice(0, 5), stems = (t: string) => new Set((t.match(/[\p{L}]{4,}/gu) ?? []).map(stem));

const UP = /\b(?:rose|increased|grew|climbed|went up|surged|jumped|soared|gained|picked up|(?:an?|the) (?:increase|rise|jump|gain))\b/i, DOWN = /\b(?:fell(?! short)|dropped|declined|decreased|went down|slid|slipped|sank|shrank|plunged|dipped|(?:an?|the) (?:decrease|drop|fall|decline|dip))\b/i;
const BETTER = /\b(?:improved|recovered|(?:an?|the) improvement|got better)\b/i, WORSE = /\b(?:worsened|deteriorated|got worse)\b/i, FLAT = /\b(?:unchanged|stayed (?:the same|flat|level|steady|stable)|held steady|did(?: not|n['’]t) change|remained (?:the same|stable|steady|flat))\b/i;
const PAST: [RegExp, string][] = [
  [/\b(?:surpassed|exceeded|beat|outperformed|topped)\b/i, "fell short of"], [/\b(?:surpasses|exceeds|beats)\b/i, "falls short of"], [/\b(?:surpassing|exceeding|beating)\b/i, "falling short of"],
  [/\b(?:surpass|exceed)\b/i, "fall short of"], [/\b(?:met|reached|achieved|hit)\b(?=\s+(?:[\w'’]+\s+){0,3}(?:target|goal|plan)s?\b)/i, "did not reach"], [/\b(?:went |got |is |are |was |were |came )?(?:well |far |just |way )?(?:above|over|past|beyond|ahead of)\b(?=\s+(?:the\s+|our\s+|its\s+|their\s+)?(?:[\w'’]+\s+)?(?:target|goal|plan)\b)/i, "below"],
  [/(?<!\bof (?:(?:the|our|its|their) )?(?:[\w'’]+ )?)\b(?:target|goal)s? (?:was|were|is|has been) (?:met|reached|achieved|hit|exceeded|surpassed|beaten)\b/i, "target was not reached"]];
const SHORT: [RegExp, string][] = [[/\bfell short of\b/i, "reached"], [/\bmissed\b/i, "reached"], [/\b(?:well |far |just |way )?(?:below|under|short of|behind)\b(?=\s+(?:the\s+|our\s+|its\s+|their\s+)?(?:[\w'’]+\s+)?(?:target|goal|plan)\b)/i, "above"]];
const NOT = /\b(?:not|never|no|none|nobody|neither|without|failed to|nearly|almost|yet to|far from|if|until|unless|should|could|would|must|to|few|hardly|barely|only)\s+(?:[\w'’]+\s+){0,2}$|n['’]t\s+(?:\w+\s+)?$/i;
const round = (v: number, d: number) => +(Math.round(+(v + "e" + d)) + "e-" + d);
/** A figure for one day or cycle: by its period, or by its own name ("Day's target"). */
const partOf = (f: Figure) => f.period ?? (/\bday['’]?s?\b/i.test(f.label) && !/whole campaign|so far/i.test(f.label) ? "one day" : undefined);
const WHOLE = /whole campaign|so far/i;
const periodKey = (t: string) => { const c = /\bcycle\s*0*(\d+)/i.exec(t)?.[1], d = /\bday\s*0*(\d+)/i.exec(t)?.[1]; return (c ? "c" + c : "") + (d ? "d" + d : ""); };

/* ---------- whose figure it is ---------- */
/** One key for a time however it is written: "Cycle 01" and "cycle 1", "29 August 2026" and "29 Aug". */
const DATE = new RegExp(`\\b(\\d{1,2}) (${MONTH})(?: 20\\d\\d)?\\b`, "i"), ISO = /\b20\d\d-(\d\d)-(\d\d)\b/;
const timeKey = (p: string) => { const i = ISO.exec(p), d = DATE.exec(p); return periodKey(p) || (i ? `${+i[2]}/${+i[1]}` : d ? `${+d[1]}/${"janfebmaraprmayjunjulaugsepoctnovdec".indexOf(d[2].slice(0, 3).toLowerCase()) / 3 + 1}` : p.toLowerCase()); };
/** "c2" says less than "c2d1", and doesn't contradict it. */
const inTime = (said: string, f: string) => said === f || (/^c\d+$/.test(said) && f.startsWith(said + "d")) || (/^d\d+$/.test(said) && f.endsWith(said) && /^c\d+d/.test(f));
const DULL = new Set("child share numbe rate total count perce the for and per with from that this were was who not all end day days work worki every whole campa resul still other than toget witho given give giver cycle distr facil healt ward wards state lga lgas place commu out under over but only more less lowes highe first last latest progr recorded planned number time times low high moder date start".split(" "));
/** The words that name a measure. Coverage has many; "target" also means the number planned. */
const naming = (f: Figure) => { const l = f.label.toLowerCase(), w = (l.match(/[\p{L}]{3,}/gu) ?? []).filter((x) => !DULL.has(x)).map(stem).filter((x) => !DULL.has(x)); if (f.ofTarget) w.push("treat", "cover", "reach", "achie", "targe", "goal", "plan", "plann", "prote"); else if (/target|plan/.test(l)) w.push("targe", "goal", "plan", "plann"); else if (/^(?:children |people )?(?:treated|reached|covered)\b/.test(l)) w.push("treat", "reach", "cover"); return new Set(w); };
type Span = { start: number; end: number; said: string };
type Named = { at: number; end: number; key: string; whole?: boolean };
/** Text between two numbers is cut where the second one's own words begin. */
const CUTS = [/[,;(]|\b(?:and|but|while|whereas|against|compared|versus|vs)\b/i, /\b(?:to|with|then)\b/i];
/**
 * Ties each number to one figure by everything the sentence says about it: its place, its time, its measure and its unit. It gives
 * back the figures each number can be. None means that nobody can say whose number it is, and the sentence is then "unchecked".
 */
function whose(t: string, nums: (Num & { at: number; to: number })[], facts: Facts): Map<Num, Figure[]> {
  const F = facts.figures, out = new Map<Num, Figure[]>(), low = t.toLowerCase();
  const find = (list: [string, string, boolean?][]) => { const got: Named[] = []; for (const [text, key, whole] of [...list].sort((a, b) => b[0].length - a[0].length)) if (text.length > 1) for (const m of low.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${esc(text.toLowerCase())}(?![\\p{L}\\p{N}])`, "gu"))) if (!got.some((g) => m.index < g.end && m.index + text.length > g.at)) got.push({ at: m.index, end: m.index + text.length, key, whole }); return got; };
  const sum = [...t.matchAll(/\b(?:overall|in total|in all|altogether|(?:for|across|over|in) (?:the |all )?(?:whole |entire |full )?(?:campaign|programme|districts|wards|facilities|lgas))\b/gi)].map((m) => ({ at: m.index, end: m.index + m[0].length, key: "", whole: true }));
  const place = [...find([...new Set(F.map((f) => f.place).filter(Boolean))].map((p) => [p, p])), ...find((facts.area ?? []).filter((a) => !F.some((f) => f.place === a)).map((a) => [a, "", true])), ...sum].sort((a, b) => a.at - b.at);
  const time = [...[...t.matchAll(new RegExp(`\\bcycle\\s*\\d+(?:,?\\s*day\\s*\\d+)?|\\bday\\s*\\d+|${DATE.source}|${ISO.source}`, "gi"))].map((m) => ({ at: m.index, end: m.index + m[0].length, key: timeKey(m[0]) })), ...find([...new Set(F.map((f) => f.period ?? "").filter((p) => p && timeKey(p) === p.toLowerCase()))].map((p) => [p, p.toLowerCase()]))].sort((a, b) => a.at - b.at);
  // The time the whole report is about needs no saying. Neither does the only time a measure has.
  const usual = new Set(F.filter((f) => f.headline && f.period).map((f) => timeKey(f.period!))), only = (f: Figure) => F.every((o) => o.measure !== f.measure || o.place !== f.place || (!!o.period && timeKey(o.period) === timeKey(f.period!)));
  // A stretch of time ("from 29 to 31 August") that no figure says it covers.
  const range = new RegExp(`\\b\\d{1,2}(?: ${MONTH})?\\s?(?:to|and|until|–|-)\\s?\\d{1,2} ${MONTH}\\b`, "i").test(t);
  const vocab = new Map(F.map((f) => [f.measure, naming(f)])), every = new Set([...vocab.values()].flatMap((v) => [...v]));
  const start = nums.map((n, i) => { if (!i) return 0; const from = nums[i - 1].to, gap = t.slice(from, n.at); for (const re of CUTS) { const m = re.exec(gap); if (m) return from + m.index; } return n.at; }), stop = nums.map((_, i) => start[i + 1] ?? t.length);
  // "812 of 1,000": one phrase with two numbers.
  const part = nums.map((n, i) => !!nums[i + 1] && !n.percent && !nums[i + 1].percent && /^\s*(?:[\p{L}]+,? ){0,3}?(?:(?:out )?of|in) (?:the |its |their |our |a )?(?:target of |plan of )?$/iu.test(t.slice(n.to, nums[i + 1].at)));
  /** "Kelo, Bruen and Dova reached 81%, 97% and 51%": taken in order. */
  const listed = (names: Named[]) => { const k = names.filter((x) => !x.whole); return nums.length > 1 && k.length === nums.length && k.every((x) => x.end <= nums[0].at) && k.slice(1).every((x, i) => /^(?:,|,? and|\s|&)+$/i.test(t.slice(k[i].end, x.at))) && nums.slice(1).every((n, i) => /^(?:,|,? and|\s|&)+$/i.test(t.slice(nums[i].to, n.at))) ? k : null; };
  const owner = (names: Named[], i: number, before: string | null | undefined): string | null | undefined => {   // undefined: nothing said; null: too many
    const n = nums[i], row = listed(names); if (row) return row[i].key;
    let mine = names.filter((x) => x.at >= start[i] && x.end <= stop[i]);
    // "Bruagale in Kelodor": the figure is the ward's, and the ward does lie there.
    const inner = mine.filter((x) => mine.some((y) => y.key !== x.key && F.some((f) => f.place === x.key && f.within === y.key))); if (inner.length) mine = mine.filter((x) => inner.includes(x) || !inner.some((y) => F.some((f) => f.place === y.key && f.within === x.key)));
    const keys = new Set(mine.map((x) => x.key)); if (!mine.length) return before;
    if (keys.size === 1) return mine[0].key;
    const after = mine.filter((x) => x.at >= n.to), pre = mine.filter((x) => x.end <= n.at);
    // "Kelo reached 81% against 77% for the campaign" names two, each in its own part. Two in one part can't be told apart.
    return new Set(mine.filter((x) => !x.whole).map((x) => x.key)).size > 1 ? null : after.length && new RegExp("\\b(?:in|for|at|on|across|over)\\s(?:the )?$", "i").test(t.slice(n.to, after[0].at)) ? after[0].key : (pre.at(-1) ?? after[0]).key;
  };
  const words = (i: number) => new Set((t.slice(start[i], stop[i]).toLowerCase().match(/[\p{L}]{3,}/gu) ?? []).filter((x) => x !== "recorded").map(stem).filter((w) => every.has(w)));
  let p: string | null | undefined, q: string | null | undefined, w = new Set<string>();
  const seen: { p?: string | null; q?: string | null; w: Set<string> }[] = nums.map((_, i) => { p = owner(place, i, p); q = owner(time, i, q); const own = words(i); if (own.size) w = own; return { p, q, w }; });
  nums.forEach((_, i) => { if (part[i]) seen[i + 1].w = seen[i].w = new Set([...words(i), ...words(i + 1)]); });
  // Words that come only after the first number still say what it is: "In Bruen, 97 (6.1%) were refused".
  seen.forEach((x, i) => { if (!x.w.size) x.w = seen.find((y, j) => j > i && y.w.size && nums[j].percent === nums[i].percent)?.w ?? x.w; });
  const fits = (f: Figure, i: number, time: boolean) => { const { p, q, w } = seen[i], v = vocab.get(f.measure)!; if (p === null || q === null) return false;
    return f.place === (p ?? "") && (!time || (q ? !!f.period && inTime(q, timeKey(f.period)) : !f.period || usual.has(timeKey(f.period)) || (/\bday\b/i.test(f.period) && /\bday['’]?s?\b/i.test(t)) || only(f))) && (part[i] || part[i - 1] || [...w].every((x) => v.has(x))); };
  const all = nums.map((n, i) => F.filter((f) => same(n, f) && fits(f, i, true)));
  nums.forEach((n, i) => {
    let c = range ? [] : all[i];
    if (part[i]) { const m = all[i + 1], w = seen[i].w, whole = (f: Figure) => /target|plan|enrol|regist|visit|record/i.test(f.label);
      const ok = (a: Figure, b: Figure) => a.measure !== b.measure && a.value <= b.value && a.place === b.place && a.period === b.period && whole(b) && !(a.label && /^(?:day['’]s |daily )?(?:target|plan)/i.test(a.label)) && [...w].every((x) => vocab.get(a.measure)!.has(x) || vocab.get(b.measure)!.has(x));
      const pairs = c.flatMap((a) => m.filter((b) => ok(a, b)).map((b) => [a, b])); c = pairs.map((x) => x[0]); all[i + 1] = pairs.map((x) => x[1]);
      const share = nums[i - 1]; if (c.length && share?.percent && /^\s*\($/.test(t.slice(share.to, n.at)) && !pairs.some(([a, b]) => round((a.value / b.value) * 100, share.dec) === share.value)) c = all[i + 1] = [];
    }
    out.set(n, c);
  });
  // "from 91.4% to 85.7%", with no time said: the first and the last, in that order.
  for (let i = 0; i + 1 < nums.length; i++) if (!time.length && /\bfrom\s+$/i.test(t.slice(0, nums[i].at)) && /^\s+(?:of [\w' ]+ )?to\s+$/i.test(t.slice(nums[i].to, nums[i + 1].at))) {
    const tr = facts.trends.find((x) => same(nums[i], x.from) && same(nums[i + 1], x.to) && fits(x.from, i, false) && [...seen[i + 1].w].every((w) => vocab.get(x.to.measure)?.has(w) ?? false)); if (tr && !range) { out.set(nums[i], [tr.from]); out.set(nums[i + 1], [tr.to]); }
  }
  return out;
}
export function check(text: string, facts: Facts): Checked {
  const issues: Issue[] = [], matches: Match[] = [], verdicts: Verdict[] = [], all = numbersIn(text), F = facts.figures;
  const places = [...new Set(F.map((f) => f.place).filter((p) => p.length > 2))].sort((a, b) => b.length - a.length), known = stems([...places, ...(facts.area ?? []), ...F.map((f) => f.label), ...F.map((f) => f.partTitle)].join(" "));
  // (9) One place, one name.
  for (const p of places) for (const m of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${esc(p)}(?![\\p{L}\\p{N}])`, "giu"))) if (m[0] !== p && !places.includes(m[0])) issues.push({ kind: "name", start: m.index, end: m.index + m[0].length, said: m[0], why: `The same place is written “${p}” in this report.`, fix: { start: m.index, end: m.index + m[0].length, text: p } });
  /** The time the whole report is about, and whether a figure is for it. */
  const own = new Set(F.filter((f) => f.headline && f.period).map((f) => timeKey(f.period!))), now = (f: Figure) => !f.period || own.has(timeKey(f.period));
  for (const s of sentences(text)) sentence(s);
  return { issues: issues.sort((a, b) => a.start - b.start), matches, sentences: verdicts };

  function sentence(s: { start: number; end: number; t: string }) {
    const t = s.t, before = issues.length, ok: Span[] = [], tied: Figure[] = [], doubt: string[] = [];
    const nums = all.filter((n) => n.start >= s.start && n.end <= s.end), named = places.filter((p, i) => has(t, p) && !places.slice(0, i).some((q) => has(t, q) && has(q, p))), action = ACTION.test(t.trim());
    const about = [...new Map(F.map((f) => [f.measure, f.label])).entries()].filter(([, l]) => has(t, l)).filter(([, l], _i, a) => !a.some(([, o]) => o !== l && has(o, l))).map(([k]) => k), hit = new Map<Num, Figure[]>();
    const span = (m: RegExpExecArray | RegExpMatchArray): Span => ({ start: s.start + m.index!, end: s.start + m.index! + m[0].length, said: m[0] });
    const word = (re: RegExp) => { const m = re.exec(t); return m && !NOT.test(t.slice(Math.max(0, m.index - 30), m.index)) ? span(m) : null; };
    const words = (re: RegExp) => [...t.matchAll(re)].map(span), by = (w: { start: number }) => [...nums].sort((a, b) => Math.abs(a.start - w.start) - Math.abs(b.start - w.start));
    const say = (kind: Issue["kind"], w: Span, why: string, fix?: Fix) => { issues.push({ kind, start: w.start, end: w.end, said: w.said, why, fix }); ok.push(w); }, swap = (w: Span, x: string): Fix => ({ start: w.start, end: w.end, text: x });
    const periods = [...new Set([...t.matchAll(/\bcycle\s*\d+(?:,?\s*day\s*\d+)?|\bday\s*\d+(?!\s*of)/gi)].map((m) => periodKey(m[0])))], others = [...t.matchAll(OTHER)].map((m) => m[0]), covers = COVER.test(t);
    /* The coverage figures a sentence can be about. More than one kind may fit "coverage", so a claim must be wrong for all of them. */
    const cover = (): Figure[] => {
      if ((!covers && !LOST.test(t)) || others.length || named.length > 1 || periods.length > 1) return [];
      const c = F.filter((f) => f.ofTarget && (named.length ? f.place === named[0] : !f.place) && (periods.length ? !!f.period && periodKey(f.period) === periods[0] : named.length ? true : f.headline)); return about.some((k) => c.some((f) => f.measure === k)) ? c.filter((f) => about.includes(f.measure)) : c;
    };
    const rows = () => { const c = F.filter((f) => f.ofTarget && f.place && now(f)); return about.some((k) => c.some((f) => f.measure === k)) ? c.filter((f) => about.includes(f.measure)) : c; };
    const tie = (f: Figure) => { tied.push(f); };

    /* ---- how many places: "3 of 9 districts reached 95% or more", "the lowest of 9 districts" ---- */
    const counted = new Set<Num>(), sort = (w: string) => (/district|lga/i.test(w) ? /district|lga/i : /ward/i.test(w) ? /ward/i : /facilit/i.test(w) ? /facilit/i : null);
    for (const m of t.matchAll(/(?:\b(\d+|none|all) of (?:the )?|\b(?:the|of|all) )(\d+) (?:health )?(districts|lgas|wards|facilities)\b(?:([^.;,\d]{0,40}?)\b(reached|at|above|over|under|below)(?: at least)? (\d+(?:\.\d+)?)(?:%| per ?cent)( of (?:(?:its|their|the) )?targets?)?( or (?:more|above|over))?)?/gi)) {
      const re = sort(m[3])!, some = F.filter((f) => f.ofTarget && f.place && now(f) && re.test(f.kind ?? "")), main = F.find((f) => f.headline && f.ofTarget && !f.place)?.measure,
        // Nets, households and people each have a share of a target. Without a word about which, the report's main one is meant.
        rows = new Set(some.map((f) => f.measure)).size > 1 && main && !/\b(?:households?|people|persons?|visited)\b/i.test(t) ? some.filter((f) => f.measure === main) : some, one = [...new Set(rows.map((f) => f.measure))]; if (one.length !== 1 || new Set(rows.map((f) => f.place)).size !== rows.length) continue; if (rows.length !== +m[2] || (m[1] && m[6] && named.length)) { if (rows.length > 1) doubt.push(m[2] + " " + m[3]); continue; }
      const v = +m[6] / 100, low = /under|below/i.test(m[5] ?? ""), strict = /above|over/i.test(m[5] ?? "") && !m[8], hits = rows.filter((f) => (low ? f.value < v : strict ? f.value > v : f.value >= v)).length, said = !m[1] ? null : /none/i.test(m[1]) ? 0 : /all/i.test(m[1]) ? rows.length : +m[1];
      const a = s.start + m.index, whole = said !== null && !!m[6] && hits === said && !/\b(?:not|never|n['’]t)\b/i.test(m[4] ?? ""), end = a + (whole ? m[0].length : m[0].search(new RegExp(m[3], "i")) + m[3].length); if (said !== null && !whole) continue;
      ok.push({ start: a, end, said: t.slice(m.index, end - s.start) }); rows.slice(0, 1).forEach(tie); for (const n of nums) if (n.start >= a && n.end <= end + 1) counted.add(n);
    }

    /* ---- "After Kelo, the next lowest is Bruen, with 81.0%" ---- */
    for (const m of t.matchAll(/\bafter ([^,.;]+), the next (lowest|highest) is ([^,.;]+), with ([\d.]+)%/gi)) {
      const get = (p: string) => F.filter((f) => f.ofTarget && f.place === p.trim() && now(f)), a = get(m[1]), b = get(m[3]); if (a.length !== 1 || b.length !== 1 || !a[0].kind || a[0].measure !== b[0].measure || a[0].kind !== b[0].kind || (a[0].within ?? "") !== (b[0].within ?? "")) continue;
      const list = F.filter((f) => f.measure === a[0].measure && f.kind === a[0].kind && (f.within ?? "") === (a[0].within ?? "") && f.place && now(f)).map((f) => f.value).sort((x, y) => (/low/i.test(m[2]) ? x - y : y - x)), n = nums.find((x) => x.percent && x.start >= s.start + m.index && x.end <= s.start + m.index + m[0].length + 1);
      if (!n || !same(n, b[0]) || new Set(list).size !== list.length || list[0] !== a[0].value || list[1] !== b[0].value) continue;
      ok.push({ start: s.start + m.index, end: s.start + m.index + m[0].length, said: m[0] }); counted.add(n); matches.push({ start: n.start, end: n.end, figure: b[0] }); tie(b[0]);
    }

    /* ---- numbers ---- */
    for (const n of nums) {
      if (counted.has(n)) continue;
      const near = text.slice(Math.max(s.start, n.start - 30), n.start), told = text.slice(n.end, n.end + 40);
      if (n.points) {
        const pc = F.filter((f) => f.percent), gap = (a: number, b: number) => round(Math.abs(a - b) * 100, n.dec) === n.value || Math.abs(round(a * 100, n.dec) - round(b * 100, n.dec)).toFixed(n.dec) === n.value.toFixed(n.dec);
        const mine = cover(), then = (f: Figure) => (periods.length ? !!f.period && periods.includes(periodKey(f.period)) : now(f)), short = (mine.length ? mine : pc).filter((f) => f.ofTarget && gap(f.value, 1)), one = short.find((f) => then(f) && (named.length ? named.includes(f.place) : !f.place)) ?? short[0] ?? pc.find((f, i) => pc.some((g, j) => j > i && g.measure === f.measure && gap(f.value, g.value)));
        // Any two figures may happen to be this far apart. These are the two that the sentence is about.
        const here = (f: Figure) => (named.length ? named.includes(f.place) : !f.place), meant = (f: Figure, g: Figure) => f.measure === g.measure && here(f) && here(g) && gap(f.value, g.value) && (f.place !== g.place ? f.period === g.period : periods.length > 1 ? !!f.period && !!g.period && periods.includes(periodKey(f.period)) && periods.includes(periodKey(g.period)) : facts.trends.some((x) => x.from === f && x.to === g || (x.measure === f.measure && x.from.place === f.place && x.from.period === f.period && x.to.period === g.period)));
        if (one && !(one.ofTarget && here(one) && then(one) && gap(one.value, 1)) && !pc.some((f, i) => pc.some((g, j) => i !== j && meant(f, g)))) doubt.push(n.said);
        if (one) { matches.push({ start: n.start, end: n.end, figure: one }); ok.push(n); tie(one); } else say("number", n, "No two figures in this report are this many points apart."); continue;
      }
      if (n.percent && n.value === 100 && /(?:target|goal|full)\W{0,3}(?:of |is |at |being )?\W?$|\b(?:would|should) be\s$/i.test(near)) { ok.push(n); continue; }
      // "More than 80%", "nearly 95%": a limit on the figure, not the figure itself.
      const lim = /\b(more than|over|above|at least|exceed\w*|pass(?:ed|es)?|crossed|topped|cleared|under|below|less than|nearly|almost|just under|close to|up to)\s+$/i.exec(near), exact = F.filter((f) => same(n, f));
      if (lim && n.percent) {
        const c = cover(), w = { start: n.start - lim[0].length, end: n.end, said: text.slice(n.start - lim[0].length, n.end) }, up = /more|over|above|least|exceed|pass|cross|top|clear/i.test(lim[1]), close = /nearly|almost|just|close/i.test(lim[1]), v = n.value / 100;
        const holds = (f: Figure) => up ? (/least/i.test(lim[1]) ? f.value >= v : f.value > v) : close ? Math.abs(f.value - v) <= .03 && f.value < v + .005 : f.value < v;
        if (c.length && !action && !new RegExp(PLACES, "i").test(t.slice(0, Math.max(0, w.start - s.start)))) { if (c.every(holds)) { ok.push(w); c.forEach(tie); } else if (!c.some(holds)) say("number", w, `This report shows ${c[0].shown} (${c[0].label}${at(c[0])}).`, swap(w, ends(c[0], n))); else doubt.push(w.said); continue; }
        if (!exact.length || !close) { doubt.push(w.said); ok.push(w); continue; }
      }
      let c = exact;
      if (!c.length && !n.percent) { // (4) a sum or a difference of two that are here
        const pool = F.filter((f) => !f.percent && (f.headline || named.includes(f.place))), one = pool.find((f, i) => pool.some((o, j) => j > i && (Math.abs(f.value - o.value) === n.value || f.value + o.value === n.value)));
        if (one) { matches.push({ start: n.start, end: n.end, figure: one }); ok.push(n); doubt.push(n.said); continue; }
      }
      if (n.percent && LOST.test(t)) { // "12.0% were missed" is the rest of a coverage figure
        const mine = cover(), rest = mine.find((f) => round((1 - f.value) * 100, n.dec) === n.value); if (rest) { matches.push({ start: n.start, end: n.end, figure: rest }); ok.push(n); tie(rest); ok.push(...words(new RegExp(LOST.source, "gi"))); continue; }
        const wrong = mine.find((f) => same(n, f)); if (wrong) { say("measure", n, `${n.said} is the share reached (${wrong.label}). The share missed is ${round((1 - wrong.value) * 100, 1)}%.`, swap(n, `${round((1 - wrong.value) * 100, Math.max(1, n.dec))}%`)); continue; }
      }
      if (!c.length) {
        // How many places, or a plan: nothing here counts that, so it isn't called wrong.
        if (action || (!n.percent && new RegExp(`^\\s*(?:(?:of|out of) (?:the |our )?[\\d,]+ |of (?:the |our )?)?(?:[\\p{L}-]+ ){0,2}(?:${PLACES})`, "iu").test(told))) { doubt.push(n.said); ok.push(n); continue; }
        // The likeliest figure they meant: same measure or place when named, then the closest.
        const pool = F.filter((f) => f.percent === n.percent), d = (f: Figure) => Math.abs((n.percent ? f.value * 100 : f.value) - n.value) / Math.max(1, Math.abs(n.value)) + (about.length && !about.includes(f.measure) ? 1 : 0) + (named.length ? named.includes(f.place) ? 0 : 1 : f.place ? .05 : 0);
        const best = pool.sort((a, b) => d(a) - d(b))[0], close = best && d(best) < (named.length === 1 && best.place === named[0] ? .6 : .35);
        say("number", n, `${n.said} is not in this report.${close ? ` The closest is ${best.shown} (${best.label}${at(best)}).` : ""}`, close ? { start: n.start, end: n.end, text: ends(best, n) } : undefined); continue;
      }
      const rank = (f: Figure) => (named.includes(f.place) ? 0 : 4) + (about.includes(f.measure) ? 0 : 2) + (f.headline ? 0 : 1) + (periods.length && f.period && periods.includes(periodKey(f.period)) ? -5 : 0); c = [...c].sort((a, b) => rank(a) - rank(b));
      if (named.length === 1 && c.every((f) => f.place && f.place !== named[0])) {
        const right = F.find((f) => f.place === named[0] && f.measure === c[0].measure);
        if (right) { say("place", n, `${n.said} is the figure for ${c[0].place}. ${named[0]} has ${right.shown}.`, { start: n.start, end: n.end, text: ends(right, n) }); continue; }
      }
      // The right number for another cycle or day.
      if (periods.length === 1 && c.every((f) => f.period && !periodKey(f.period).includes(periods[0]))) {
        const right = F.find((f) => f.period && periodKey(f.period) === periods[0] && f.measure === c[0].measure && f.place === c[0].place);
        if (right) { say("period", n, `${n.said} is the figure for ${c[0].period}. For ${right.period} it is ${right.shown}.`, { start: n.start, end: n.end, text: ends(right, n) }); continue; }
      }
      // (3) Named one measure, gave another's number.
      const unit = nums.filter((x) => x.percent === n.percent && !x.points).length === 1, own = about.filter((k) => F.some((f) => f.measure === k && f.percent === n.percent)), here = stems(t), lab = (f: Figure) => [...stems(f.label)].some((x) => here.has(x));
      const right = !unit ? undefined : own.length === 1 && c.every((f) => f.measure !== own[0]) && (/\s/.test(F.find((f) => f.measure === own[0])!.label) || !c.some(lab)) ? F.find((f) => f.measure === own[0] && f.percent === n.percent && (named.length ? named.includes(f.place) : !f.place)) : !n.percent && !c.some(lab) ? ((l) => (l.length === 1 ? l[0] : undefined))(F.filter((f) => f.headline && !f.percent && lab(f))) : undefined;
      if (right) { say("measure", n, `${n.said} is “${c[0].label}”. “${right.label}” is ${right.shown}.`, { start: n.start, end: n.end, text: ends(right, n) }); continue; }
      hit.set(n, c); matches.push({ start: n.start, end: n.end, figure: c[0] }); ok.push(n); tie(c[0]);
      // The figure is here, but is the sentence about it?
      if (n.percent && c[0].ofTarget && LOST.test(t) && !/\bmissed (?:the|our|its|their) (?:target|goal)/i.test(t)) doubt.push(n.said);
      if (c[0].place && !named.includes(c[0].place) && c.every((f) => f.place)) doubt.push(n.said);
      if (periods.length && !(c[0].period && periods.some((p) => periodKey(c[0].period!).includes(p))) && !/\bday \d+ of/i.test(t)) doubt.push(n.said);
      if (!n.percent && !lab(c[0]) && !/\b(?:of|out of|against|target\w*)\W+(?:the |a |our )*$/i.test(near)) doubt.push(n.said);
      if (n.percent && !(c[0].ofTarget ? covers : lab(c[0])) && !named.length) doubt.push(n.said);
    }

    /* ---- parts of a whole, in words ---- */
    for (const m of t.matchAll(new RegExp(`\\b(${WORDNUM}|\\d+) (?:in|out of)(?: every)? (${WORDNUM}|\\d+)\\b|\\b(?<!first |second )(half|(?:a|one) third|two thirds|(?:a|one) quarter|three quarters)\\b`, "gi"))) {
      const w = span(m), num = (x: string) => /^\d/.test(x) ? +x : wordValue(x), v = m[3] ? ({ h: .5, a: /third/i.test(m[3]) ? 1 / 3 : .25, o: /third/i.test(m[3]) ? 1 / 3 : .25, t: /two/i.test(m[3]) ? 2 / 3 : .75 } as Record<string, number>)[m[3][0].toLowerCase()] : num(m[1]) / num(m[2]); if (!(v < 1.01)) continue;
      const c = new RegExp(`^(?:[\\s,]*(?:of|the|all|our|\\p{L}+)){0,3}\\s+(?:${PLACES})`, "iu").test(t.slice(m.index + m[0].length)) || action || named.length ? [] : cover(), lost = LOST.test(t), gap = c.map((f) => Math.abs((lost ? 1 - f.value : f.value) - v));
      if (!c.length) { doubt.push(w.said); ok.push(w); continue; } const over = /\b(?:more than|over|at least)\s$/i.test(t.slice(0, m.index)), under = /\b(?:less than|under|fewer than)\s$/i.test(t.slice(0, m.index));
      if (over || under) { const h = c.map((f) => { const x = lost ? 1 - f.value : f.value; return over ? x > v : x < v; }); if (h.every(Boolean)) { ok.push({ ...w, start: w.start - 10 }); c.forEach(tie); if (lost) ok.push(...words(new RegExp(LOST.source, "gi"))); continue; } if (h.some(Boolean)) { doubt.push(w.said); continue; } }
      if (!over && !under && Math.max(...gap) <= .03) { ok.push(w); c.forEach(tie); if (lost) ok.push(...words(new RegExp(LOST.source, "gi"))); } else if (over || under || Math.min(...gap) > .1) say("number", w, `This report shows ${c[0].shown} (${c[0].label}${at(c[0])})${lost ? `, so ${round((1 - c[0].value) * 100, 1)}% were missed` : ""}.`); else doubt.push(w.said);
    }

    /* (1) "Surpassed the target" */
    if (/\b(?:target|goal|plan)s?\b/i.test(t) && !others.length) for (const [list, over] of [[PAST, true], [SHORT, false]] as const) for (const [re, x] of list) {
      const w = word(re); if (!w) continue; const many = new RegExp(`\\b(?:all|every|each|both|no|most|some|many|several|few|half|only)\\b[^.]*\\b(?:${PLACES})|\\b(?:${WORDNUM}|\\d+) (?:of (?:the )?(?:${WORDNUM}|\\d+) )?(?:\\w+ )?(?:${PLACES})`, "i").test(t); if (many) break;
      const tgt = /\b(?:target|goal|plan) (?:of|was|is) ([\d,.]+\d)(?!\d*\s?%)/i.exec(t), near = by(w), pc = near.find((n) => n.percent && n.value !== 100 && (!hit.has(n) || hit.get(n)!.some((f) => f.ofTarget)) && !issues.some((i) => i.start === n.start)), goal = tgt && nums.find((n) => n.start === s.start + tgt.index + tgt[0].length - tgt[1].length && !n.percent), got = goal && near.find((n) => n !== goal && !n.percent && !n.points);
      let shares: number[] = [], why = "";
      if (goal && got) { shares = [got.value / goal.value]; why = `${got.said} is ${shares[0] < 1 ? "less" : "not less"} than the target of ${goal.said}.`; }
      else if (pc) { shares = [pc.value / 100]; why = `${pc.said} is ${shares[0] < 1 ? "below" : "not below"} the target. Reaching it would be 100%.`; }
      else { const c = cover(); shares = c.map((f) => f.value); if (c[0]) why = `This report shows ${c[0].shown} ${c[0].label.toLowerCase()}${at(c[0])}. Reaching the target would be 100%.`; }
      if (!shares.length) continue; const wrong = shares.map((v) => (over ? v < 1 : v >= 1));
      if (wrong.every(Boolean)) { say("target", w, why, swap(w, x)); break; } if (!wrong.some(Boolean)) { ok.push(w); if (!pc && !goal) cover().forEach(tie); }
    }

    /* (2) Which way it went: from A to B in the sentence, between two cycles or days named, or the report's own first and last */
    const topic = (tr: Trend) => about.includes(tr.measure) || (tr.from.ofTarget ? covers && !others.length : [...stems(tr.label)].some((x) => stems(t).has(x) && !["share", "numbe", "visit", "house"].includes(x)));
    const trend = (): { a: number; b: number; said: string; low: boolean } | null => {
      const low = /refus|closed|nobody|missed|dropout|drop-off|side effect|late|still to reach|duplicat/i.test(t), claims = nums.filter((n) => !n.points), m = /\bfrom\b/i.exec(t), two = m && claims.filter((n) => n.start > s.start + m.index);
      const tr = facts.trends.find((x) => topic(x) && (named.length ? named.includes(x.from.place) : !x.from.place)); 
      if (two && two.length >= 2 && two[0].percent === two[1].percent && /\bto\b/i.test(text.slice(two[0].end, two[1].start))) {
        // Both numbers can be right and still be told backwards.
        const p = hit.get(two[0])?.filter((f) => f.period), q = hit.get(two[1])?.filter((f) => f.period), pair = p?.flatMap((f) => (q ?? []).filter((o) => o.measure === f.measure && o.place === f.place).map((o) => [f, o])), back = pair?.length && pair.every(([f, o]) => periodKey(f.period!).localeCompare(periodKey(o.period!), "en", { numeric: true }) > 0);
        if (back) doubt.push(two[0].said);      // told from the later one to the earlier one
        if (back) return { a: pair![0][1].value, b: pair![0][0].value, low: tr?.lowIsGood ?? low, said: `It was ${pair![0][1].shown}${at(pair![0][1])} and ${pair![0][0].shown}${at(pair![0][0])}, so the other way round.` };
        return { a: two[0].value, b: two[1].value, low: tr?.lowIsGood ?? low, said: `The figures go ${two[1].value > two[0].value ? "up" : two[1].value < two[0].value ? "down" : "nowhere"}: from ${two[0].said} to ${two[1].said}.` }; }
      if (!tr) return null; const key = (f: Figure) => (f.period ? periodKey(f.period) : ""); let A = tr.from, B = tr.to;
      if (periods.length === 2) { const f = periods.map((p) => F.find((x) => x.measure === tr.measure && x.place === tr.from.place && key(x) === p)); if (!f[0] || !f[1]) return null; [A, B] = f as Figure[]; } else if (periods.length === 1 && (key(tr.to) !== periods[0] || F.some((f) => f.measure === tr.measure && f.period && ![key(tr.from), key(tr.to)].includes(key(f))))) return null;
      tie(A); return { a: A.value, b: B.value, low: tr.lowIsGood ?? low, said: `${tr.label} went from ${A.shown}${at(A)} to ${B.shown}${at(B)}.` };
    };
    for (const [re, dir] of [[UP, "up"], [DOWN, "down"], [BETTER, "better"], [WORSE, "worse"], [FLAT, "same"]] as const) {
      const w = dir === "same" ? ((m) => m && span(m))(re.exec(t)) : word(re); if (!w || action) continue; const x = trend(); if (!x) continue;
      const went = Math.abs(x.b - x.a) < 1e-9 ? "same" : x.b > x.a ? "up" : "down", want = dir === "better" ? x.low ? "down" : "up" : dir === "worse" ? x.low ? "up" : "down" : dir;
      if (went === want) { ok.push(w); continue; } if (dir === "same" && Math.abs(x.b - x.a) < .015) continue;
      say("direction", w, `${x.said}${dir === "better" || dir === "worse" ? ` For this measure, lower is ${x.low ? "better" : "worse"}.` : ""}`, swap(w, went === "same" ? "stayed the same" : dir === "better" ? "worsened" : dir === "worse" ? "improved" : went === "up" ? "rose" : "fell"));
    }
    { const w = word(/\b(?:more than |nearly |almost )?(?:doubled|tripled|halved)\b/i), x = w && !action && trend(); if (w && x && x.a) { const r = x.b / x.a, fit = /doub/i.test(w.said) ? r >= 1.9 && r < 2.6 : /trip/i.test(w.said) ? r >= 2.8 && r < 3.6 : r <= .55 && r > .4; if (fit) ok.push(w); else if (/doub/i.test(w.said) ? r < 1.8 : /trip/i.test(w.said) ? r < 2.6 : r > .6) say("direction", w, x.said, swap(w, r > 1 ? "rose" : r < 1 ? "fell" : "stayed the same")); } }

    /* A figure for one day or cycle called the overall one */
    for (const w of words(/\b(?:overall|in total|cumulative(?:ly)?|(?:for |over |across )?the (?:whole|entire|full) campaign(?!['’]s target so far))\b/gi)) {
      const n = nums.find((n) => hit.has(n) && n.start > w.start && !/[,;]\s/.test(text.slice(w.end, n.start))) ?? by(w).find((n) => hit.has(n)); if (!n || issues.some((i) => i.kind === "period" && i.why.startsWith(n.said + " covers"))) continue;
      if (!hit.get(n)!.every(partOf)) { ok.push(w); continue; } const f = hit.get(n)![0], whole = F.find((x) => x.measure === f.measure && !partOf(x) && !x.place) ?? (f.percent && f.ofTarget ? F.find((x) => x.ofTarget && WHOLE.test(x.label) && !x.place) : undefined);
      say("period", w, `${n.said} covers only ${partOf(f)}, not the whole campaign.${whole ? ` For the whole campaign it is ${whole.shown}.` : ""}`, whole ? { start: n.start, end: n.end, text: ends(whole, n) } : swap(w, `for ${partOf(f)}`));
    }
    if (about.some((k) => WHOLE.test(F.find((f) => f.measure === k)!.label))) ok.push(...words(/\bwhole campaign\b/gi));

    /* (6) (7) (10) (13) (14) */
    if (nums.some((n) => !n.points)) { const w = word(/\bsynced\b/i); if (w) /\bby (?:the )?(?:\d{1,2}[:.]\d\d|\d{1,2} ?[ap]m|noon|midnight|end of)|\bafter \d/i.test(t) ? ok.push(w) : say("cutoff", w, "Say by when: 17:00 and the end of the day give different counts."); }
    if (!facts.trends.length) { const w = word(/\b(?:than|since|compared (?:with|to)) (?:yesterday|the day before|(?:the )?(?:last|previous) (?:day|week|cycle|round|campaign|year))\b/i); if (w) say("compare", w, "This report has no earlier figures to compare with."); }
    { const w = word(/\b(?:Unknown|Not recorded)\b(?=\s+(?:had|has|have|was|were|is|are|did|reached|needs?|came)\b)/); if (w) say("unknown", w, "This is not a place: some records did not say where they were made. They count in the total only."); }
    if (!facts.reasons && !/\b(?:may|might|could|possibly|perhaps)\b/i.test(t)) { const w = word(/\b(?:because of|because|due to|caused by|as a result of|owing to|thanks to)\b/i); if (w) say("cause", w, "No part of this report shows the reason. Say “may be”, and who should check.", swap(w, "possibly because of")); }
    { const w = word(/\b(?:resolved|closed|fixed)\b/i); if (w && /\bissues?\b/i.test(t)) { if (!facts.issues || !(facts.issues.open + facts.issues.done)) say("missing", w, "This report has no issues log, so it can't show that."); else if (/\b(?:all|every)\b/i.test(t) && facts.issues.open) say("missing", w, `${facts.issues.open} in the issues log ${facts.issues.open === 1 ? "is" : "are"} still open.`); } }

    /* (8) Best and worst follow the table */
    if (named.length === 1) for (const [re, top] of [[/\b(?:highest|led|leads?|leading|topped|came first|ahead of (?:the (?:rest|others)|all|every)|strongest)\b/i, 1], [/\b(?:lowest|lagged?(?: behind)?|lagging|trailed|trails|came last|behind (?:the (?:rest|others)|all|every)|weakest|needs? (?:the )?most (?:support|help|attention))\b/i, -1], [/\bbest\b/i, 2], [/\bworst\b/i, -2]] as const) {
      const w = word(re); if (!w || others.length && !about.length) continue; const sp = facts.spreads.find((x) => about.includes(x.measure)) ?? facts.spreads.find((x) => F.some((f) => f.part === x.part || f.measure === x.measure) && F.some((f) => f.measure === x.measure && f.place === named[0]) && (x.low.ofTarget || !covers)); if (!sp) continue;
      const high = Math.abs(top) === 2 && sp.lowIsGood ? top < 0 : top > 0, end = high ? sp.high : sp.low, mine = F.find((f) => f.measure === sp.measure && f.place === named[0] && !f.period) ?? F.find((f) => f.measure === sp.measure && f.place === named[0]); if (!mine) continue;
      if (mine.value === end.value || end.place === named[0]) { ok.push(w, ...words(/\b(?:all|every|of all)\b(?=[\w\s]*$)/gi)); tie(mine); continue; }
      const i = t.toLowerCase().indexOf(named[0].toLowerCase()); say("rank", w, `For ${sp.label.toLowerCase()} that is ${end.place}, with ${end.shown}. ${named[0]} has ${mine.shown}.`, { start: s.start + i, end: s.start + i + named[0].length, text: end.place });
    } else if (named.length === 2) for (const w of words(/\b(?:lowest|highest)\b/gi)) { const p = [...named].sort((a, b) => Math.abs(t.indexOf(a) - (w.start - s.start)) - Math.abs(t.indexOf(b) - (w.start - s.start)))[0], sp = facts.spreads.find((x) => about.includes(x.measure)) ?? facts.spreads.find((x) => x.low.ofTarget); if (sp && (/low/i.test(w.said) ? sp.low : sp.high).place === p) { ok.push(w); tie(sp.low); } }

    /* (11) Low, moderate, high, and the kinder and harsher words for them */
    const bandOf = (v: number) => (v < facts.lines[0] ? 0 : v < facts.lines[1] ? 1 : 2), BAND = ["low", "moderate", "high"], every = new RegExp(`\\b(?:all|every|each|across)\\b[^.]*\\b(?:${PLACES})`, "i").test(t);
    for (const [re, fits, strict] of [[/(?<=\()high(?=\))|\bhigh\b(?=[ -](?:result|coverage|status|level|band|performance)\b)|\b(?:is|was|were|are) high\b/i, [2], true], [/\bmoderate\b/i, [1], true], [/(?<=\()low(?=\))|\blow\b(?=[ -](?:result|coverage|status|level|band|performance)\b)|\b(?:is|was|were|are) low\b/i, [0], true], [/\b(?:excellent|outstanding|perfect|great|impressive|remarkable|very (?:good|strong|high))\b/i, [2], false], [/\b(?:good|strong|satisfactory)\b/i, [1, 2], false], [/\b(?:poor|terrible|weak|disappointing|bad|very low)\b/i, [0], false]] as [RegExp, number[], boolean][]) {
      const w = word(re); if (!w || action || /\bunknown\b/i.test(t)) continue;
      const n = nums.find((x) => hit.get(x)?.some((f) => f.ofTarget)), c = n ? [hit.get(n)!.find((f) => f.ofTarget)!] : every ? (covers && !others.length ? rows() : []) : cover(); if (!c.length) continue;
      const miss = c.filter((f) => !fits.includes(bandOf(f.value))), show = (f: Figure) => `${f.shown}${at(f)} is ${BAND[bandOf(f.value)]}: low is under ${facts.lines[0] * 100}%, high starts at ${facts.lines[1] * 100}%.`;
      if (every ? miss.length : miss.length === c.length) say("band", w, show(miss[0]), strict && !every ? swap(w, w.said.replace(/high|moderate|low/i, BAND[bandOf(miss[0].value)])) : undefined); else if (!miss.length && strict && !every) { ok.push(w); if (!n) c.forEach(tie); }
    }

    /* "Every child", "all districts", "nobody was missed" */
    if (!action && covers && !others.length) {
      const w = word(/\b(?:every|(?<!\bin )all|each|everyone|everybody|100 ?%|full coverage|complete coverage|universal coverage)\b/i), place = new RegExp(`\\b(?:every|all|each)(?: (?:of )?(?:the |our )?)? ?(?:[\\p{L}-]+ )?(?:${PLACES})`, "iu").test(t), sure = /\b(?:treated|reached|covered|protected|met|hit|achieved|exceeded|surpassed|full|complete|universal)\b/i.test(t) && !/\b(?:not|n['’]t|almost|nearly)\b/i.test(t);
      if (w && sure && !issues.some((i) => i.start === w.start)) { const c = place ? rows() : cover(), bad = c.filter((f) => f.value < 1); if (place ? bad.length : c.length && bad.length === c.length) say("target", w, place ? `Not all: ${bad.sort((a, b) => a.value - b.value)[0].place} has ${bad[0].shown}.` : `This report shows ${bad[0].shown} (${bad[0].label}${at(bad[0])}), so not everyone was reached.`); }
      const z = /\b(?:nobody|no one|no child(?:ren)?|none)\b[^.]*\b(?:missed|left)\b/i.exec(t), c = z ? cover() : []; if (z && c.length && c.every((f) => f.value < 1)) say("target", span(z), `This report shows ${c[0].shown} (${c[0].label}${at(c[0])}), so some were missed.`);
    }

    /* ---- every number is the figure of what stands beside it ---- */
    const told = nums.filter((n) => !n.points && hit.has(n)).map((n) => ({ ...n, n, at: n.start - s.start, to: n.end - s.start })), sure = whose(t, told, facts);
    for (const x of told) { const c = sure.get(x)!; if (!c.length) { doubt.push(x.said); continue; } const m = matches.find((k) => k.start === x.start)!; if (!c.includes(m.figure)) { m.figure = c[0]; tie(c[0]); } }
    // "Cycle 3 was the weakest at 85.7%": the lowest of all cycles
    for (const w of words(/\b(?:weakest|lowest|worst|strongest|highest|best)\b/gi)) { const x = told.find((n) => n.start > w.start), f = x && sure.get(x)?.[0]; if (!f?.period || f.place || !f.ofTarget || !/^\W*(?:(?:one|cycle|day|result|at|with|of)\W+)*$/i.test(text.slice(w.end, x!.start))) continue; const all = F.filter((o) => o.measure === f.measure && o.place === f.place && o.period && /^cycle/i.test(o.period) === /^cycle/i.test(f.period!)).map((o) => o.value); if (all.length > 1 && f.value === (/weak|low|worst/i.test(w.said) ? Math.min(...all) : Math.max(...all))) ok.push(w); else doubt.push(w.said); }
    if (told.length) ok.push(...words(/\b(?:in|of) all(?=,)/gi));
    // "75.0% in cycle 2, down from 80.2% in cycle 1"
    for (const w of words(/\b(?:up|down) from\b/gi)) { const i = told.findIndex((n) => n.start >= w.end), a = told[i], b = told[i - 1], f = a && sure.get(a)?.[0], g = b && sure.get(b)?.find((o) => o.measure === f?.measure && o.place === f?.place); if (f?.period && g?.period && !/\d/.test(text.slice(w.end, a.start)) && timeKey(f.period).localeCompare(timeKey(g.period), "en", { numeric: true }) < 0 && (/up/i.test(w.said) ? g.value > f.value : g.value < f.value)) ok.push(w); }
    // "Check why coverage collapsed" says that it did
    if (action && /\bwhy\b/i.test(t)) doubt.push("why");

    /* ---- the verdict ---- */
    const labels = stems(tied.map((f) => f.label + " " + f.partTitle).join(" ")), inside = (w: Span) => ok.some((o) => w.start >= o.start && w.end <= o.end) || ["targe", "cover"].includes(stem(w.said)), loose: string[] = [...doubt];
    CUES.forEach((re, i) => { for (const w of words(re)) {
      if (inside(w) || labels.has(stem(w.said)) || (action && i < 2) || /^(?:day|cycle)$/i.test(w.said) || about.some((k) => has(F.find((f) => f.measure === k)!.label, w.said))) continue;
      const pre = t.slice(0, w.start - s.start), post = t.slice(w.end - s.start); if (/^over$/i.test(w.said) && /^\s+(?:the )?(?:\w+ )?(?:cycles?|days?|weeks?|campaign|months?)\b/i.test(post)) continue; if (/^(?:well)$/i.test(w.said) && /\bas\s$/i.test(pre)) continue;
      // "a gap of 14.8 points", when those points are the two figures' own; "no records", when a figure here is named so
      if (/^gap$/i.test(w.said) && /^ of [\d.]+ (?:percentage )?points?\b/i.test(post) && nums.some((n) => n.points && ok.includes(n) && !doubt.includes(n.said))) continue;
      const next = /^no$/i.test(w.said) && /^\s+([\p{L}]+)/u.exec(post); if (next && tied.some((f) => has(f.label, "no " + next[1]))) continue;
      if (/^(?:below|under|short of|above)$/i.test(w.said) && nums.some((n) => n.points && ok.includes(n))) continue;
      if (action && i === CUES.length - 1) continue; loose.push(w.said);
    } });
    if (!action) for (const m of t.matchAll(new RegExp(`\\b${WORDNUM}\\b(?!\\s+(?:cycles?|days?|weeks?|rounds?|months?))`, "gi"))) if (!inside(span(m)) && !/^(?:one|a hundred)$/i.test(m[0])) loose.push(m[0]);
    // A name this report doesn't have, beside a figure it does.
    for (const m of t.matchAll(/(?<![\p{L}\p{N}-])\p{Lu}[\p{Ll}\p{M}]{2,}/gu)) if (!known.has(stem(m[0])) && !COMMON.has(m[0].toLowerCase()) && !new RegExp(`^${MONTH}$`, "i").test(m[0]) && !(action && !t.slice(0, m.index).trim().replace(/\W/g, ""))) { if (tied.length || covers || m.index > 3) loose.push(m[0]); }
    const wrong = issues.slice(before).length > 0 || issues.some((i) => i.kind === "name" && i.start >= s.start && i.end <= s.end);
    const result: Result = wrong ? "contradicts" : loose.length ? ABOUT_REPORT.test(t) && !nums.length && !tied.length && !covers ? "plain" : "unchecked" : tied.length ? "agrees" : action || ABOUT_REPORT.test(t) || /^[^.!?]{0,60}:\W*$/.test(t.trim()) || !/\p{L}/u.test(t) ? "plain" : "unchecked"; // a statement nobody could tie to a figure is never passed in silence
    verdicts.push({ start: s.start + (t.length - t.trimStart().length), end: s.start + t.trimEnd().length, result, loose: result === "unchecked" ? [...new Set(loose)] : [] });
  }
}
export const applyFix = (text: string, f: Fix) => text.slice(0, f.start) + (/^[A-Z]/.test(text.slice(f.start, f.end)) ? f.text[0].toUpperCase() + f.text.slice(1) : f.text) + text.slice(f.end);

/* A first draft, made only from the figures given. It must always pass check(). */
export function draft(facts: Facts): string {
  const out: string[] = [], lowr = (s: string) => /^[A-Z]{2}/.test(s) ? s : s[0].toLowerCase() + s.slice(1), seen = new Set<string>();
  for (const f of facts.figures.filter((x) => x.headline && !seen.has(x.measure) && (seen.add(x.measure), true)).slice(0, 4)) {
    const gap = round(Math.abs(1 - f.value) * 100, 1);
    out.push(`${f.label}${f.period ? ` for ${f.period}` : ""}: **${f.shown}**${f.ofTarget ? f.value < 1 ? `, ${gap} points below the target` : ", so the target was reached" : ""}.`);
  }
  for (const t of facts.trends.slice(0, 2)) if (t.from.shown !== t.to.shown) out.push(`${t.label} ${t.to.value > t.from.value ? "rose" : "fell"} from ${t.from.shown} in ${t.from.period} to ${t.to.shown} in ${t.to.period}.`);
  const told = new Set<string>();
  for (const s of facts.spreads) { const k = s.label + s.by; if (told.has(k) || told.size >= 3) continue; told.add(k); out.push(s.adds ? `${s.label} by ${lowr(s.by)}: the most is ${s.high.shown}, in ${s.high.place}.` : `${s.label} by ${lowr(s.by)}: from ${s.low.shown} in ${s.low.place} to ${s.high.shown} in ${s.high.place}.`); }
  // Whatever the rules would question is left for a person to write.
  return out.map((x) => "- " + x).filter((x) => check(x, facts).sentences.every((v) => v.result === "agrees")).join("\n");
}
