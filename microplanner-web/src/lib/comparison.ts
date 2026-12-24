// The plan next to the outside sources, one row per place: villages against the last campaign, health areas also
// against WorldPop. No UI here. The limit is the server's (MP_SOURCE_GAP_PERCENT), the same as for the questions.

import type { AreaFigures, Comparison, Dashboard, WithoutPastData } from "../api/types";

export type Verdict = "missing" | "check" | "ok" | "no_data";

export interface ComparisonRow {
  key: string;
  name: string;
  under: string | null;
  kind: "plan" | "area" | "village";
  ours: number | null;
  campaign: number | null;
  worldpop: number | null;
  /** The largest difference in percent of our number, with its sign: the source minus ours. */
  gap: number | null;
  /** Which source that difference is with. */
  gapSource: GapSource | null;
  verdict: Verdict;
}

export type GapSource = "campaign" | "worldpop";

const SOURCE_WORDS: Record<GapSource, string> = { campaign: "The last campaign", worldpop: "WorldPop" };

/** "WorldPop has 25% more people", "The last campaign has 8% fewer": the difference, said with its source. */
export function gapWords(row: Pick<ComparisonRow, "gap" | "gapSource">): string {
  if (row.gap === null || row.gapSource === null) return "";
  const amount = Math.abs(row.gap).toLocaleString("en-US", { maximumFractionDigits: 1 });
  if (Math.abs(row.gap) < 0.05) return `${SOURCE_WORDS[row.gapSource]} has the same`;
  return `${SOURCE_WORDS[row.gapSource]} has ${amount}% ${row.gap > 0 ? "more" : "fewer"} people`;
}

const RANK: Record<Verdict, number> = { missing: 0, check: 1, ok: 2, no_data: 3 };

function areaRow(a: AreaFigures, limit: number, kind: "plan" | "area"): ComparisonRow {
  const gaps: [GapSource, number][] = [];
  if (typeof a.registered?.gap_percent === "number") gaps.push(["campaign", a.registered.gap_percent]);
  if (typeof a.worldpop?.gap_percent === "number") gaps.push(["worldpop", a.worldpop.gap_percent]);
  const [gapSource, gap] = gaps.sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))[0] ?? [null, null];
  const verdict = gap === null ? "no_data" : Math.abs(gap) > limit ? "check" : "ok";
  return {
    key: a.location_id ?? "plan",
    name: a.name,
    under: null,
    kind,
    ours: a.people,
    campaign: a.registered?.value ?? null,
    worldpop: a.worldpop?.value ?? null,
    gap,
    gapSource,
    verdict,
  };
}

function villageRow(c: Comparison, limit: number): ComparisonRow {
  const verdict =
    c.plan_value === null ? "missing" : c.gap_percent !== null && Math.abs(c.gap_percent) <= limit ? "ok" : "check";
  const under = c.detail.health_area;
  return {
    key: c.boundary_code,
    name: c.location_name ?? c.boundary_name,
    under: typeof under === "string" ? under : null,
    kind: "village",
    ours: c.plan_value,
    campaign: c.value,
    worldpop: null,
    gap: c.gap_percent,
    gapSource: c.gap_percent === null ? null : "campaign",
    verdict,
  };
}

/** The totals first, then the villages: what needs a look before what is fine. */
export function comparisonRows(
  dashboard: Dashboard,
  comparison: Comparison[],
  withoutPastData: WithoutPastData[],
): { areas: ComparisonRow[]; villages: ComparisonRow[] } {
  const limit = dashboard.gap_limit_percent;
  const campaign = comparison.filter((c) => c.source === "hcm_golden_set" && c.field === "population");
  const villages = [
    ...campaign.map((c) => villageRow(c, limit)),
    ...(campaign.length ? withoutPastData : []).map((v): ComparisonRow => ({
      key: v.location_id,
      name: v.name,
      under: v.health_area,
      kind: "village",
      ours: v.population,
      campaign: null,
      worldpop: null,
      gap: null,
      gapSource: null,
      verdict: "no_data",
    })),
  ];
  const hasSource = (a: AreaFigures) => a.registered !== null || a.worldpop !== null;
  const areas = dashboard.areas.length > 1 ? [areaRow(dashboard.total, limit, "plan")] : [];
  return {
    areas: hasSource(dashboard.total) ? [...areas, ...dashboard.areas.map((a) => areaRow(a, limit, "area"))] : [],
    villages: villages.sort(
      (a, b) =>
        RANK[a.verdict] - RANK[b.verdict] ||
        Math.abs(b.gap ?? 0) - Math.abs(a.gap ?? 0) ||
        a.name.localeCompare(b.name),
    ),
  };
}

/** "14 of 16 villages agree with the last campaign (less than 15% apart). 1 is different, 1 is not in the plan." */
export function comparisonSentence(villages: ComparisonRow[], limit: number): string | null {
  const count = (v: Verdict) => villages.filter((r) => r.verdict === v).length;
  const compared = villages.length - count("no_data");
  if (!compared) return null;
  const rest = [
    count("check") && `${count("check")} ${count("check") === 1 ? "is" : "are"} different`,
    count("missing") && `${count("missing")} ${count("missing") === 1 ? "is" : "are"} not in the plan`,
    count("no_data") && `${count("no_data")} ${count("no_data") === 1 ? "has" : "have"} no past data`,
  ].filter(Boolean);
  const first = `${count("ok")} of ${compared} villages agree with the last campaign (at most ${limit}% apart).`;
  return rest.length ? `${first} ${rest.join(", ")}.` : first;
}
