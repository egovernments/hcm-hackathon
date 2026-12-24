// The districts overview, a page of its own (Ch 10.12):
//   #/overview         every built plan's district next to the outside sources, the largest gap first
//   #/overview/<id>    one district by health area; an area opens the plan screen filtered to it

import { useMemo } from "react";
import { api } from "../../api/client";
import type { Dashboard, Microplan } from "../../api/types";
import { ErrorNote, Spinner, useLoad } from "../../components/ui";
import { formatNumber, plural } from "../../labels";
import { go } from "../../route";
import { AttentionChip, LargestGap, OverviewCard, SourceCell } from "./OverviewTable";

const BUILT = new Set(["issue_review", "final"]);
/** Too few people are as far away as too many. A plan without any source comes last. */
function gapSize({ total }: Dashboard): number {
  return total.largest_gap ? Math.abs(total.largest_gap.percent) : -1;
}

export function OverviewPage({ id }: { id: string | null }) {
  return id ? <DistrictPage planId={id} /> : <AllDistricts />;
}

function AllDistricts() {
  const plans = useLoad(() => api.microplans(), []);
  // The same array between renders, so the dashboards below load once.
  const built = useMemo(() => plans.data?.filter((p) => BUILT.has(p.status)) ?? null, [plans.data]);
  return (
    <>
      <div className="row page-head">
        <div className="grow">
          <h1 className="big">Districts overview</h1>
          <p className="lead flush">
            Each plan's district next to last campaign's households, WorldPop and the buildings. The largest gap comes
            first.
          </p>
        </div>
      </div>
      <ErrorNote error={plans.error} />
      {!built && !plans.error && <Spinner label="Loading your plans…" />}
      {built?.length === 0 && (
        <div className="c pad">
          <p className="flush">No plan is built yet. Build one, then load the outside data on its plan screen.</p>
        </div>
      )}
      {built && built.length > 0 && <DistrictsTable plans={built} />}
    </>
  );
}

function DistrictsTable({ plans }: { plans: Microplan[] }) {
  const boards = useLoad(
    () => Promise.all(plans.map((p) => api.dashboard(p.id).then((d): [Microplan, Dashboard] => [p, d]))),
    [plans],
  );
  if (boards.error) return <ErrorNote error={boards.error} />;
  if (!boards.data) return <Spinner label="Comparing the districts…" />;
  const rows = [...boards.data].sort(([, a], [, b]) => gapSize(b) - gapSize(a));
  return (
    <div className="c pad scroll">
      <table className="t">
        <thead>
          <tr>
            <th>District</th>
            <th className="r">Largest gap</th>
            <th>Needs</th>
            <th className="r">People in the plan</th>
            <th className="r">Last campaign</th>
            <th className="r">WorldPop</th>
            <th className="r">Buildings → people</th>
            <th className="r">Areas to act on</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([plan, board]) => {
            const t = board.total;
            const acting = board.areas.filter((a) => a.attention === "act").length;
            return (
              <tr key={plan.id}>
                <th scope="row">
                  <button className="q nowrap" onClick={() => go({ page: "overview", id: plan.id })}>
                    {plan.boundary_name}
                  </button>
                  <div className="muted small light">{plan.name}</div>
                </th>
                <td className="r">
                  <LargestGap gap={t.largest_gap} limit={board.gap_limit_percent} />
                </td>
                <td>
                  <AttentionChip attention={t.attention} />
                  {t.reasons.length > 0 && <div className="muted small">{t.reasons.join(" · ")}</div>}
                </td>
                <td className="r">{formatNumber(t.people)}</td>
                <td className="r">
                  <SourceCell source={t.registered} limit={board.gap_limit_percent} />
                </td>
                <td className="r">
                  <SourceCell source={t.worldpop} limit={board.gap_limit_percent} />
                </td>
                <td className="r">
                  {t.buildings === null ? (
                    <span className="muted">—</span>
                  ) : (
                    <>
                      {formatNumber(t.buildings)} →{" "}
                      <SourceCell source={t.building_people} limit={board.gap_limit_percent} />
                    </>
                  )}
                </td>
                <td className="r">{acting ? plural(acting, "area") : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DistrictPage({ planId }: { planId: string }) {
  const data = useLoad(() => Promise.all([api.microplan(planId), api.dashboard(planId)]), [planId]);
  if (data.error) return <ErrorNote error={data.error} />;
  if (!data.data) return <Spinner label="Comparing the health areas…" />;
  const [plan, board] = data.data;
  return (
    <>
      <div className="row page-head">
        <div className="grow">
          <button className="q" onClick={() => go({ page: "overview", id: null })}>
            ← All districts
          </button>
          <h1 className="big">{plan.boundary_name}: where to look first</h1>
          <p className="lead flush">{plan.name}</p>
        </div>
        <button className="s" onClick={() => go({ page: "plan", id: plan.id, step: "plan" })}>
          Open the plan
        </button>
      </div>
      {board.areas.length === 0 ? (
        <div className="c pad">
          <p className="flush">This plan is not built yet: there is nothing to compare.</p>
        </div>
      ) : (
        <OverviewCard dashboard={board} onPickArea={(area) => go({ page: "plan", id: plan.id, step: "plan", area })} />
      )}
    </>
  );
}
