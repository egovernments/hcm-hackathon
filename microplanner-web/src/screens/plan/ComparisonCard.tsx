// The plan next to the last campaign and WorldPop. What needs a look is shown, what agrees is folded away.

import { useState } from "react";
import { api } from "../../api/client";
import type { Dashboard } from "../../api/types";
import { Chip, ErrorNote, Spinner, useLoad } from "../../components/ui";
import { comparisonRows, comparisonSentence, gapWords, type ComparisonRow, type Verdict } from "../../lib/comparison";
import { go } from "../../route";
import { formatNumber, plural, type Tone } from "../../labels";
import { ShowMore, useShown } from "./Filters";

const VERDICT: Record<Verdict, { word: string; tone: Tone }> = {
  missing: { word: "Not in the plan", tone: "red" },
  check: { word: "Check", tone: "amber" },
  ok: { word: "OK", tone: "green" },
  no_data: { word: "No past data", tone: "grey" },
};

export function ComparisonCard({
  planId,
  dashboard,
  version,
}: {
  planId: string;
  dashboard: Dashboard;
  /** Changes when the plan does: load again. */
  version: number;
}) {
  const data = useLoad(() => Promise.all([api.allComparison(planId), api.withoutPastData(planId)]), [planId], version);
  const [all, setAll] = useState(false);
  const [shown, more] = useShown(20, String(all));
  if (!data.data) return data.error ? <ErrorNote error={data.error} /> : <Spinner label="Comparing…" />;

  const { areas, villages } = comparisonRows(dashboard, ...data.data);
  const limit = dashboard.gap_limit_percent;
  const sentence = comparisonSentence(villages, limit);
  const toCheck = villages.filter((r) => r.verdict === "check" || r.verdict === "missing");
  const listed = all ? villages : toCheck;
  const hidden = villages.length - toCheck.length;

  if (!areas.length && !villages.length)
    return (
      <div className="c pad">
        <h2>Is the plan close to what others counted?</h2>
        <p className="muted flush">
          Nothing to compare with yet. Last campaign&apos;s households would show who was registered where, and WorldPop
          needs the villages on the map: this plan has neither yet. Load last campaign&apos;s households or the village
          outlines in Decisions, under “Show sites, rates and own files”.
        </p>
        <button className="s gap-above" onClick={() => go({ page: "plan", id: planId, step: "decisions" })}>
          Go to Decisions to load them
        </button>
      </div>
    );

  return (
    <div className="c pad">
      <h2>Is the plan close to what others counted?</h2>
      <p className="flush spaced-small">
        <strong>{sentence ?? "There is no earlier campaign to compare the villages with."}</strong>
      </p>
      <div className="scroll">
        <table className="t">
          <thead>
            <tr>
              <th>Place</th>
              <th className="r">Our plan</th>
              <th className="r">Last campaign</th>
              <th className="r">WorldPop</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {areas.map((r) => (
              <Row key={r.key} row={r} />
            ))}
            {listed.slice(0, shown).map((r) => (
              <Row key={r.key} row={r} />
            ))}
          </tbody>
        </table>
      </div>
      <div className="row gap-above">
        <ShowMore shown={shown} total={listed.length} onMore={more} noun="village" />
        {hidden > 0 && (
          <button className="q" onClick={() => setAll(!all)}>
            {all ? "Show only what to check" : `Show the other ${plural(hidden, "village")}`}
          </button>
        )}
      </div>
      <p className="muted small flush">
        All numbers are people. “Check” means more than {limit}% apart; the next steps ask you about it. WorldPop is an
        estimate from satellite pictures, good for a whole health area but not for one village.
      </p>
    </div>
  );
}

function Row({ row }: { row: ComparisonRow }) {
  const verdict = VERDICT[row.verdict];
  return (
    <tr className={row.kind === "village" ? undefined : "total-row"}>
      <th scope="row" className={row.kind === "village" ? "light" : undefined}>
        {row.name}
        <span className="muted small light">
          {row.kind === "area" ? " · whole health area" : row.kind === "plan" ? " · whole plan" : ""}
        </span>
      </th>
      <td className="r">{formatNumber(row.ours)}</td>
      <td className="r">{formatNumber(row.campaign)}</td>
      <td className="r">{formatNumber(row.worldpop)}</td>
      <td>
        <Chip tone={verdict.tone}>{verdict.word}</Chip>{" "}
        {row.verdict === "check" && row.gap !== null && <span className="muted small block">{gapWords(row)}</span>}
      </td>
    </tr>
  );
}
