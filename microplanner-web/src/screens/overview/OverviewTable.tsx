// The districts overview (Ch 10.12): per health area, the plan next to every outside source, and which areas need
// someone first. The API works it all out with the same limits as the issues; this only shows it.

import type { AreaFigures, Dashboard, SourceFigure } from "../../api/types";
import { Chip } from "../../components/ui";
import { formatPercent } from "../../lib/format";
import { formatNumber, plural, type Tone } from "../../labels";

export const ATTENTION: Record<string, { word: string; tone: Tone }> = {
  act: { word: "Act", tone: "red" },
  check: { word: "Check", tone: "amber" },
  fine: { word: "Fine", tone: "green" },
};

export function AttentionChip({ attention }: { attention: string }) {
  const a = ATTENTION[attention] ?? { word: attention, tone: "grey" as Tone };
  return <Chip tone={a.tone}>{a.word}</Chip>;
}

/** "+22.1% WorldPop": what the rows are sorted by. */
export function LargestGap({ gap, limit }: { gap: AreaFigures["largest_gap"]; limit: number }) {
  if (!gap) return <span className="muted">—</span>;
  return (
    <>
      <strong className={Math.abs(gap.percent) > limit ? "down" : undefined}>{formatPercent(gap.percent)}</strong>
      <div className="muted small nowrap">{gap.source}</div>
    </>
  );
}

/** "2,140 (+9.7%)", red when the gap is above the limit. A source that was not loaded: a dash, never 0. */
export function SourceCell({ source, limit }: { source: SourceFigure | null; limit: number }) {
  if (!source) return <span className="muted">—</span>;
  const far = source.gap_percent !== null && Math.abs(source.gap_percent) > limit;
  return (
    <>
      {formatNumber(Math.round(source.value))}
      {source.gap_percent !== null && (
        <span className={far ? "down" : "muted"}> ({formatPercent(source.gap_percent)})</span>
      )}
    </>
  );
}

function issuesText(area: AreaFigures): string {
  const total = Object.values(area.open_issues).reduce((s, n) => s + n, 0);
  if (!total) return "—";
  const blocking = area.open_issues.blocking ?? 0;
  return blocking ? `${total} (${blocking} to decide)` : String(total);
}

export function OverviewCard({
  dashboard,
  onPickArea,
}: {
  dashboard: Dashboard;
  onPickArea: (areaId: string) => void;
}) {
  const limit = dashboard.gap_limit_percent;
  const missing = (["hcm_golden_set", "worldpop", "google_open_buildings"] as const).filter(
    (s) => !dashboard.sources.includes(s),
  );
  const row = (area: AreaFigures, isTotal: boolean) => (
    <tr key={area.location_id ?? "total"} className={isTotal ? "total-row" : undefined}>
      <th scope="row">
        {isTotal ? (
          area.name
        ) : (
          <button
            className="q nowrap"
            title="Show this health area's sites"
            onClick={() => area.location_id && onPickArea(area.location_id)}
          >
            {area.name}
          </button>
        )}
      </th>
      <td className="r">
        <LargestGap gap={area.largest_gap} limit={limit} />
      </td>
      <td>
        <AttentionChip attention={area.attention} />
        {area.reasons.length > 0 && <div className="muted small">{area.reasons.join(" · ")}</div>}
      </td>
      <td className="r">{formatNumber(area.people)}</td>
      <td className="r">
        <SourceCell source={area.registered} limit={limit} />
        {area.villages_missing > 0 && (
          <div className="down small">
            {plural(area.villages_missing, "village")} missing ({formatNumber(area.people_missing)} people)
          </div>
        )}
      </td>
      <td className="r">
        <SourceCell source={area.worldpop} limit={limit} />
      </td>
      <td className="r">
        {area.buildings === null ? (
          <span className="muted">—</span>
        ) : (
          <>
            {formatNumber(area.buildings)} → <SourceCell source={area.building_people} limit={limit} />
          </>
        )}
      </td>
      <td className="r">
        {area.in_reach === null ? <span className="muted">—</span> : `${Math.round(area.in_reach * 100)}%`}
      </td>
      <td className="r">{issuesText(area)}</td>
    </tr>
  );

  return (
    <div className="c pad">
      <div className="row">
        <h2 className="grow flush">By health area</h2>
        <span className="muted small">A difference above {limit}% needs a look</span>
      </div>
      <p className="muted small sub">
        Every health area next to last campaign's households, WorldPop and the buildings, the largest gap first. Click
        an area to open its sites in the plan.
      </p>
      <div className="scroll">
        <table className="t">
          <thead>
            <tr>
              <th>Health area</th>
              <th className="r">Largest gap</th>
              <th>Needs</th>
              <th className="r">People in the plan</th>
              <th className="r">Last campaign</th>
              <th className="r">WorldPop</th>
              <th className="r">Buildings → people</th>
              <th className="r">In reach</th>
              <th className="r">To look at</th>
            </tr>
          </thead>
          <tbody>{dashboard.areas.map((a) => row(a, false))}</tbody>
          <tfoot>{row(dashboard.total, true)}</tfoot>
        </table>
      </div>
      {missing.length > 0 && (
        <p className="muted small flush gap-above">
          Not loaded yet:{" "}
          {missing
            .map(
              (s) =>
                ({
                  hcm_golden_set: "last campaign's households",
                  worldpop: "WorldPop (a file on the server)",
                  google_open_buildings: "buildings",
                })[s],
            )
            .join(", ")}
          . Load them below to fill the empty columns.
        </p>
      )}
    </div>
  );
}
