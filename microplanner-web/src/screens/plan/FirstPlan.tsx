// Step 5, "First plan": the numbers worked out from the files. Only to look at; the next step changes things.

import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { Microplan } from "../../api/types";
import { ErrorNote, Spinner, useAction } from "../../components/ui";
import { filterSites, type SiteFilter } from "../../lib/filters";
import { formatNumber, plural } from "../../labels";
import { go } from "../../route";
import { ShowMore, SiteSearch, useShown } from "./Filters";
import { NumberDrawer } from "./NumberDrawer";
import { usePlanData } from "./planData";
import { SiteCard } from "./SiteCard";
import { AreaTable, TotalTiles } from "./Totals";

const nothingChanges = async () => undefined;

/** `area`: open with the sites of this health area (from the districts overview). */
export function FirstPlan({ plan, area, onChange }: { plan: Microplan; area?: string; onChange: () => Promise<void> }) {
  const { data, error } = usePlanData(plan.id);
  const [drawer, setDrawer] = useState<{ locationId: string; field: string } | null>(null);
  const [filter, setFilter] = useState<SiteFilter>({ query: "", areaId: area ?? "" });
  const [shown, more] = useShown(30, JSON.stringify(filter));
  const action = useAction();
  const loaded = data !== null;
  useEffect(() => {
    if (!area || !loaded) return;
    setFilter({ query: "", areaId: area });
    document.getElementById("sites")?.scrollIntoView({ block: "start" });
  }, [area, loaded]);

  if (!data) return error ? <ErrorNote error={error} /> : <Spinner label="Loading the plan…" />;
  const { summary, places, issues, story, vehicles } = data;
  const sites = places.filter((p) => p.level === "site");
  const villages = places.filter((p) => p.level === "settlement");
  const areas = places.filter((p) => p.level === "health_area");
  const matches = filterSites(sites, villages, filter);
  const open = issues.filter((i) => i.status === "open").length;
  const people = summary.totals.find((t) => t.field === "population")?.value;

  const backToFiles = async () => {
    const done = await action.run(() => api.reopenPlan(plan.id));
    if (!done) return;
    await onChange();
    go({ page: "plan", id: plan.id, step: "files" });
  };

  return (
    <>
      <div className="row page-head">
        <div className="grow">
          <h1 className="big">{story.length ? "The plan so far" : "Your first plan is ready"}</h1>
          <p className="lead flush">
            {plural(villages.length, "village")}, {plural(sites.length, "site")}, {plural(areas.length, "health area")}.
            Every number comes from your files. Click an underlined number to see how it was made.
          </p>
        </div>
        <button className="s" onClick={() => go({ page: "overview", id: plan.id })}>
          Where to look first
        </button>
        {summary.status === "issue_review" && (
          <button className="q" disabled={action.busy} onClick={() => void backToFiles()}>
            Go back to the files
          </button>
        )}
      </div>

      {!summary.is_current && (
        <div className="note spaced">
          <strong>The files changed since this plan was made.</strong>{" "}
          <button className="q" onClick={() => go({ page: "plan", id: plan.id, step: "places" })}>
            Make it again
          </button>
        </div>
      )}
      {story.length > 0 && (
        <div className="note info spaced">
          These are the numbers with your {plural(story.length, "change")} in them.
        </div>
      )}
      <ErrorNote error={action.error ?? error} />

      <TotalTiles totals={summary.totals} before={null} />

      <h2>By health area</h2>
      <AreaTable summary={summary} />

      <h2 className="gap-above-lg" id="sites">
        Sites and their villages
      </h2>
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
            onNumber={(locationId, field) => setDrawer({ locationId, field })}
            onChanged={nothingChanges}
          />
        ))}
        <ShowMore shown={shown} total={matches.length} onMore={more} noun="site" />
      </div>

      <div className="row page-foot">
        <button className="b" onClick={() => go({ page: "plan", id: plan.id, step: "decisions" })}>
          Next: {open ? `answer ${plural(open, "question")}` : "decisions"}
        </button>
        <span className="muted">
          {open
            ? `We checked this plan for ${formatNumber(people)} people and found ${plural(open, "thing")} to ask you.`
            : "There is nothing open to decide."}
        </span>
      </div>

      {drawer && (
        <NumberDrawer
          planId={plan.id}
          locationId={drawer.locationId}
          field={drawer.field}
          vehicles={vehicles}
          editable={false}
          onClose={() => setDrawer(null)}
          onChanged={nothingChanges}
        />
      )}
    </>
  );
}
