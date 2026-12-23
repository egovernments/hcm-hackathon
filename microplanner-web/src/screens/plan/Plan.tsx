// Step 5, "Plan & improve": the built plan, the things to look at, and every way to change it. This file loads the
// data and lays out the page; each card is its own component.

import { useCallback, useEffect, useState } from "react";
import { api } from "../../api/client";
import type { Dashboard, EditFix, Issue, Location, Microplan, PlanSummary, Rate, Total } from "../../api/types";
import { ErrorNote, NotYet, Spinner, useAction } from "../../components/ui";
import { filterIssues, filterSites, type IssueFilter, type SiteFilter } from "../../lib/filters";
import { DECISION_WORD, type Decision } from "../../lib/issues";
import { formatNumber, plural } from "../../labels";
import { go } from "../../route";
import { BuildingsPanel, MapCard } from "./Buildings";
import { IssueFilters, ShowMore, SiteSearch, useShown } from "./Filters";
import { DecidedList, IssueCard } from "./IssueCard";
import { NumberDrawer } from "./NumberDrawer";
import { OutsideData } from "./OutsideData";
import { AddPlace } from "./PlanEdits";
import { RatesPanel } from "./RatesPanel";
import { SiteCard } from "./SiteCard";
import { AreaTable, BeforeAfter, TotalTiles } from "./Totals";

interface PlanData {
  summary: PlanSummary;
  dashboard: Dashboard;
  places: Location[];
  issues: Issue[];
  rates: Rate[];
  vehicles: string[];
}

async function loadPlan(planId: string): Promise<PlanData> {
  const [summary, dashboard, places, issues, rates, mapping] = await Promise.all([
    api.plan(planId),
    api.dashboard(planId),
    api.allLocations(planId),
    api.issues(planId),
    api.rates(planId),
    api.mapping(planId), // only for the vehicle codes of "use your own vehicle"
  ]);
  const vehicles = mapping.fields.find((f) => f.field === "transport_mode")?.codes ?? [];
  return { summary, dashboard, places, issues, rates, vehicles };
}

function population(place: Location): number {
  const value = place.numbers.population?.final_value;
  return typeof value === "number" ? value : 0;
}

/** `area`: open with the sites of this health area (from the districts overview). */
export function Plan({ plan, area, onChange }: { plan: Microplan; area?: string; onChange: () => Promise<void> }) {
  const [data, setData] = useState<PlanData | null>(null);
  const [before, setBefore] = useState<Total[] | null>(null);
  const [lastChange, setLastChange] = useState<string | null>(null);
  const [version, setVersion] = useState(0); // bumps on every change, so the map and side panels reload
  const [drawer, setDrawer] = useState<{ locationId: string; field: string } | null>(null);
  const [siteFilter, setSiteFilter] = useState<SiteFilter>({ query: "", areaId: area ?? "" });
  const loaded = data !== null;
  // Opened from the districts overview: show that health area's sites, once they are on the page.
  useEffect(() => {
    if (!area || !loaded) return;
    setSiteFilter({ query: "", areaId: area });
    document.getElementById("sites")?.scrollIntoView({ block: "start" });
  }, [area, loaded]);
  const [issueFilter, setIssueFilter] = useState<IssueFilter>({ query: "", severity: "all", rule: "" });
  const [sitesShown, moreSites] = useShown(30, JSON.stringify(siteFilter));
  const [issuesShown, moreIssues] = useShown(25, JSON.stringify(issueFilter));
  const load = useAction();
  const action = useAction();

  const runLoad = load.run; // stable; the object around it is new on every render
  const refresh = useCallback(async () => {
    const next = await runLoad(() => loadPlan(plan.id));
    if (next) setData(next);
  }, [runLoad, plan.id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Any change: remember the totals before it, so the screen can show before → after. */
  const changed = async (what: string) => {
    setBefore(data?.summary.totals ?? null);
    setLastChange(what);
    setVersion((v) => v + 1);
    await refresh();
    await onChange();
  };

  if (!data) return load.error ? <ErrorNote error={load.error} /> : <Spinner label="Loading the plan…" />;
  const { summary, dashboard, places, issues, rates, vehicles } = data;
  const sites = places.filter((p) => p.level === "site");
  const villages = places.filter((p) => p.level === "settlement");
  const areas = places.filter((p) => p.level === "health_area");
  const open = issues.filter((i) => i.status === "open");
  const decided = issues.filter((i) => i.status !== "open" && i.decided_by !== "engine");
  const editable = summary.status === "issue_review";
  const villagePeople = villages.reduce((sum, v) => sum + population(v), 0);
  const totalPeople = summary.totals.find((t) => t.field === "population")?.value ?? 0;
  const siteMatches = filterSites(sites, villages, siteFilter);
  const openShown = filterIssues(open, issueFilter);
  const touched = decided.length > 0 || places.some((p) => Object.values(p.numbers).some((n) => n.chosen === "user"));

  const decide = async (issue: Issue, decision: Decision, note?: string, edit?: EditFix) => {
    const done = await action.run(() => api.decideIssue(plan.id, issue.id, decision, note, edit));
    if (done) await changed(`${DECISION_WORD[decision]}: ${issue.message}`);
  };

  const reopen = async () => {
    const done = await action.run(() => api.reopenPlan(plan.id));
    if (!done) return;
    await onChange();
    go({ page: "plan", id: plan.id, step: "columns" });
  };

  return (
    <>
      <div className="row page-head">
        <div className="grow">
          <h1 className="big">{touched ? "Plan & improve" : "Your first plan is ready."}</h1>
          <p className="lead flush">
            {plural(villages.length, "village")}, {plural(sites.length, "site")}, {plural(areas.length, "health area")}.
            Click any underlined number to see where it comes from.
          </p>
        </div>
        <button className="s" onClick={() => go({ page: "overview", id: plan.id })}>
          Where to look first
        </button>
        {editable && (
          <button className="q" disabled={action.busy} onClick={() => void reopen()}>
            Go back to the files
          </button>
        )}
      </div>

      {plan.status === "final" && (
        <div className="note info spaced">
          <strong>This plan is final.</strong> To change it, reopen it on the Output page; that makes a new version.
        </div>
      )}
      {!summary.is_current && (
        <div className="note spaced">
          <strong>The files changed since this plan was built.</strong> Numbers can be seen but not changed.{" "}
          <button className="q" onClick={() => go({ page: "plan", id: plan.id, step: "places" })}>
            Build it again
          </button>
        </div>
      )}
      <ErrorNote error={action.error ?? load.error} />
      {lastChange && before && (
        <div className="note info rise spaced">
          <strong>{lastChange}</strong>
          <BeforeAfter before={before} after={summary.totals} />
        </div>
      )}

      <TotalTiles totals={summary.totals} before={before} />

      <div className="cols">
        <div className="main stack">
          <h2 className="flush" id="sites">
            Sites
          </h2>
          <SiteSearch value={siteFilter} onChange={setSiteFilter} areas={areas} />
          {siteMatches.length < sites.length && (
            <p className="muted small flush">
              {siteMatches.length
                ? `${plural(siteMatches.length, "site")} of ${sites.length}`
                : "No site or village matches."}
            </p>
          )}
          {siteMatches.slice(0, sitesShown).map(({ site, villages: shownVillages, byVillage }) => (
            <SiteCard
              key={site.id}
              planId={plan.id}
              site={site}
              sites={sites}
              allVillages={villages}
              villages={shownVillages}
              expand={byVillage}
              editable={editable}
              onNumber={(locationId, field) => setDrawer({ locationId, field })}
              onChanged={changed}
            />
          ))}
          <ShowMore shown={sitesShown} total={siteMatches.length} onMore={moreSites} noun="site" />
          {editable && (
            <AddPlace planId={plan.id} areas={areas} sites={sites} villages={villages} onChanged={changed} />
          )}
          <MapCard planId={plan.id} places={places} version={version} />
          <p className="small flush">
            {villagePeople === totalPeople ? (
              <strong className="up">
                ✓ Population adds up: the villages ({formatNumber(villagePeople)}) = the plan total (
                {formatNumber(totalPeople)}).
              </strong>
            ) : (
              <strong className="down">
                Villages add up to {formatNumber(villagePeople)}, the plan total is {formatNumber(totalPeople)}.
              </strong>
            )}
          </p>
          <AreaTable summary={summary} />
        </div>

        <aside className="side stack">
          <h2 className="flush">
            {open.length ? `${plural(open.length, "thing")} to look at` : "Nothing to look at ✓"}
          </h2>
          {open.length > 1 && <IssueFilters value={issueFilter} onChange={setIssueFilter} issues={open} />}
          {openShown.length < open.length && (
            <p className="muted small flush">
              {openShown.length ? `${plural(openShown.length, "thing")} of ${open.length}` : "Nothing matches."}
            </p>
          )}
          {openShown.slice(0, issuesShown).map((issue) => (
            <IssueCard
              key={issue.id}
              issue={issue}
              sites={sites}
              villages={villages}
              vehicles={vehicles}
              busy={action.busy || !editable}
              onDecide={(decision, note, edit) => decide(issue, decision, note, edit)}
            />
          ))}
          <ShowMore shown={issuesShown} total={openShown.length} onMore={moreIssues} noun="thing" />
          {decided.length > 0 && <DecidedList issues={decided} />}
          <RatesPanel planId={plan.id} rates={rates} areas={areas} editable={editable} onChanged={changed} />
          <OutsideData
            planId={plan.id}
            editable={editable}
            version={version}
            gapLimit={dashboard.gap_limit_percent}
            onChanged={changed}
          />
          <BuildingsPanel planId={plan.id} editable={editable} version={version} onChanged={changed} />
          <NotYet title="Ask about this plan">
            There is no chat endpoint yet. Every change here goes through the buttons, and each one is logged.
          </NotYet>
        </aside>
      </div>

      <div className="row page-foot">
        <button className="b" onClick={() => go({ page: "plan", id: plan.id, step: "output" })}>
          Next: final check and output
        </button>
        {open.length > 0 && (
          <span className="muted">{plural(open.length, "suggestion")} still open. You can come back to them.</span>
        )}
      </div>

      {drawer && (
        <NumberDrawer
          planId={plan.id}
          locationId={drawer.locationId}
          field={drawer.field}
          vehicles={vehicles}
          editable={editable}
          onClose={() => setDrawer(null)}
          onChanged={changed}
        />
      )}
    </>
  );
}
