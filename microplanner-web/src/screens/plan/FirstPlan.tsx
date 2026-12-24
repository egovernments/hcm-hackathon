// "Plan": the answer on one screen. How many nets for how many people, whether that agrees with the last campaign, and
// the numbers of the whole plan or of one part of it. Only to look at; "Review" changes things.

import { useMemo, useState, type ReactNode } from "react";
import { api } from "../../api/client";
import type { Microplan } from "../../api/types";
import { ErrorNote, Spinner, useAction, useLoad } from "../../components/ui";
import { comparisonRows, comparisonSentence } from "../../lib/comparison";
import { countMap } from "../../lib/countMap";
import { filterSites, type SiteFilter } from "../../lib/filters";
import { openTopics, topicsOf } from "../../lib/topics";
import { formatNumber, plural } from "../../labels";
import { go } from "../../route";
import { ShowMore, SiteSearch, useShown } from "./Filters";
import { ComparisonCard } from "./ComparisonCard";
import { CountMapCard } from "./CountMapCard";
import { NumberDrawer } from "./NumberDrawer";
import { usePlanData, type PlanData } from "./planData";
import { NumbersPanel, UnitTable, unitsOf } from "./PlanNumbers";
import { SiteCard } from "./SiteCard";

const nothingChanges = async () => undefined;

type How = { locationId: string; field: string };

/** `area`: open with this health area chosen (from the districts overview). */
export function FirstPlan({ plan, area, onChange }: { plan: Microplan; area?: string; onChange: () => Promise<void> }) {
  const { data, error } = usePlanData(plan.id);
  const outside = useLoad(() => Promise.all([api.outlines(plan.id), api.allComparison(plan.id)]), [plan.id]);
  const [picked, setPicked] = useState<string | null>(area ?? null);
  const [how, setHow] = useState<How | null>(null);
  const action = useAction();
  const map = useMemo(
    () => (data && outside.data ? countMap(outside.data[0], data.places, data.dashboard, outside.data[1]) : null),
    [data, outside.data],
  );

  if (!data) return error ? <ErrorNote error={error} /> : <Spinner label="Loading the plan…" />;
  const { summary, places, issues, dashboard } = data;
  const total = Object.fromEntries(summary.totals.map((t) => [t.field, t.value]));
  const units = unitsOf(summary, places, dashboard.areas);
  const unit = units.find((u) => u.id === picked) ?? null;
  const isSite = unit !== null && unit.villages !== null;
  const open = openTopics(topicsOf(issues)).length;
  const villages = comparisonRows(dashboard, outside.data?.[1] ?? [], []).villages;
  // Villages the campaign knows and the plan does not are a question of Review, not a wrong count.
  const compared = comparisonSentence(
    villages.filter((v) => v.verdict !== "missing"),
    dashboard.gap_limit_percent,
  );
  const count = (level: string) => places.filter((p) => p.level === level).length;
  const pick = (id: string) => setPicked(id === picked ? null : id);

  const collects = plan.data_source === "collect";
  const backToSource = async () => {
    if (collects) return go({ page: "plan", id: plan.id, step: "answers" }); // more answers can join at any time
    const done = await action.run(() => api.reopenPlan(plan.id));
    if (!done) return;
    await onChange();
    go({ page: "plan", id: plan.id, step: "files" });
  };

  return (
    <>
      <div className="row page-head">
        <div className="grow">
          <h1 className="big">
            {formatNumber(total.nets)} nets for {formatNumber(total.population)} people
          </h1>
          <p className="lead flush">
            {plural(count("site"), "site")}, {plural(count("settlement"), "village")}. {compared}
          </p>
        </div>
        <div className="row tight">
          {summary.status === "issue_review" && (
            <button className="s" disabled={action.busy} onClick={() => void backToSource()}>
              {collects ? "Back to the answers" : "Change the files"}
            </button>
          )}
          <button className="b" onClick={() => go({ page: "plan", id: plan.id, step: "review" })}>
            {open ? `Review ${plural(open, "topic")}` : "See your answers"}
          </button>
        </div>
      </div>
      {!summary.is_current && (
        <div className="note spaced">
          <strong>{collects ? "The answers" : "The files"} changed since this plan was made.</strong>{" "}
          <button className="q" onClick={() => go({ page: "plan", id: plan.id, step: "places" })}>
            Make it again
          </button>
        </div>
      )}
      <ErrorNote error={action.error ?? error} />

      <div className={`answer ${map ? "" : "no-map"}`}>
        {map && <CountMapCard map={map} limit={dashboard.gap_limit_percent} picked={picked} onPick={pick} />}
        <NumbersPanel
          name={unit?.name ?? "Whole plan"}
          values={unit?.values ?? total}
          isAll={!unit}
          places={unit && !isSite ? places.filter((p) => p.level === "site" && p.parent_id === unit.id) : []}
          onAll={() => setPicked(null)}
          onHow={isSite ? (field) => setHow({ locationId: unit.id, field }) : undefined}
        />
      </div>
      <UnitTable units={units} total={total} limit={dashboard.gap_limit_percent} picked={picked} onPick={pick} />
      {dashboard.areas.some((a) => a.registered) && units.some((u) => u.figures) && (
        <p className="muted small gap-above">
          The difference is the last campaign compared with this plan. WorldPop is an estimate from satellite pictures.
        </p>
      )}

      <div className="stack gap-above-lg">
        <Fold title="Every site and its villages, and where each number comes from">
          <Sites plan={plan} data={data} areaId={unit && !isSite ? unit.id : ""} onHow={setHow} />
        </Fold>
        <Fold title="Every village next to the last campaign">
          <ComparisonCard planId={plan.id} dashboard={dashboard} version={data.story.length} />
        </Fold>
      </div>

      {how && (
        <NumberDrawer
          planId={plan.id}
          locationId={how.locationId}
          field={how.field}
          codes={data.codes}
          editable={false}
          onClose={() => setHow(null)}
          onChanged={nothingChanges}
        />
      )}
    </>
  );
}

/** Long lists stay closed, and are only made when somebody opens them. */
function Fold({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="c fold" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{title}</summary>
      {open && children}
    </details>
  );
}

function Sites({
  plan,
  data,
  areaId,
  onHow,
}: {
  plan: Microplan;
  data: PlanData;
  areaId: string;
  onHow: (how: How) => void;
}) {
  const [filter, setFilter] = useState<SiteFilter>({ query: "", areaId });
  const [shown, more] = useShown(10, JSON.stringify(filter));
  const sites = data.places.filter((p) => p.level === "site");
  const villages = data.places.filter((p) => p.level === "settlement");
  const areas = data.places.filter((p) => p.level === "health_area");
  const matches = filterSites(sites, villages, filter);
  return (
    <div className="stack">
      <SiteSearch value={filter} onChange={setFilter} areas={areas} />
      {matches.length < sites.length && (
        <p className="muted small flush">
          {matches.length ? `${plural(matches.length, "site")} of ${sites.length}` : "No site or village matches."}
        </p>
      )}
      {matches.slice(0, shown).map(({ site, villages: found, byVillage }) => (
        <SiteCard
          key={site.id}
          planId={plan.id}
          site={site}
          sites={sites}
          allVillages={villages}
          villages={found}
          expand={byVillage}
          editable={false}
          onNumber={(locationId, field) => onHow({ locationId, field })}
          onChanged={nothingChanges}
        />
      ))}
      <ShowMore shown={shown} total={matches.length} onMore={more} noun="site" />
    </div>
  );
}
