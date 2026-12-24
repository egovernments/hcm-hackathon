// "Finish": check the plan and make it final, then send it to HCM, download it or print it. What it says is below,
// one part at a time; a printout has all of them.

import { useEffect, useMemo, useState } from "react";
import { api } from "../../api/client";
import type { Check, Microplan, PlanSummary } from "../../api/types";
import { useCurrency, useMasterData } from "../../components/Currency";
import { ReasonForm } from "../../components/ReasonForm";
import { ErrorNote, Spinner, useAction, useLoad } from "../../components/ui";
import { comparisonRows, comparisonSentence } from "../../lib/comparison";
import { formatMinutes } from "../../lib/format";
import { formatMoney } from "../../lib/money";
import { planInWords } from "../../lib/planInWords";
import { notesByPlace } from "../../lib/story";
import { stillToCheck } from "../../lib/suggestions";
import { openTopics, topicsOf } from "../../lib/topics";
import { formatNumber, plural } from "../../labels";
import { go } from "../../route";
import { Answered } from "../decisions/Answered";
import { CostCard } from "../final/CostCard";
import { Downloads } from "../final/Downloads";
import { FirstAndNow } from "../final/FirstAndNow";
import { HcmExport } from "../final/HcmExport";
import { History } from "../final/History";
import { PlanWords } from "../final/PlanWords";
import { ToCheck } from "../final/ToCheck";
import { MapCard } from "../plan/Buildings";
import { AreaTable } from "../plan/Totals";
import { TryButton } from "../try/TryButton";
import { Checks } from "./Checks";
import { SiteSheet, SiteSheets } from "./SiteSheets";

async function loadFinish(planId: string) {
  const [summary, places, issues, rates, log, story, outputs, checks, dashboard, comparison, withoutPast, timing] =
    await Promise.all([
      api.plan(planId),
      api.allLocations(planId),
      api.issues(planId),
      api.rates(planId),
      api.changeLog(planId),
      api.story(planId),
      api.outputs(planId),
      api.checks(planId),
      api.dashboard(planId),
      api.allComparison(planId),
      api.withoutPastData(planId),
      api.timing(planId),
    ]);
  const { villages } = comparisonRows(dashboard, comparison, withoutPast);
  const compared = comparisonSentence(villages, dashboard.gap_limit_percent);
  return { summary, places, issues, rates, log, story, outputs, checks, compared, timing };
}

const TABS = [
  ["result", "First and now"],
  ["changes", "What changed"],
  ["map", "Map"],
  ["field", "For the field team"],
  ["sites", "Site sheets"],
  ["words", "In simple words"],
] as const;
type Tab = (typeof TABS)[number][0];

/** The map needs a moment to load before it can be printed. */
const PRINT_DELAY_MS = 1200;

export function Finish({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const data = useLoad(() => loadFinish(plan.id), [plan.id], plan.status);
  const action = useAction();
  const [ranNow, setRanNow] = useState<Check[] | null>(null);
  const [reopening, setReopening] = useState(false);
  const [tab, setTab] = useState<Tab>("result");
  const [printing, setPrinting] = useState(false);
  const isFinal = plan.status === "final";

  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    const timer = setTimeout(() => window.print(), PRINT_DELAY_MS);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("afterprint", done);
    };
  }, [printing]);

  if (!data.data) return data.error ? <ErrorNote error={data.error} /> : <Spinner label="Loading the plan…" />;
  const { summary, issues, outputs, checks, timing } = data.data;
  const open = openTopics(topicsOf(issues)).length;
  const failed = (ranNow ?? []).filter((c) => !c.passed && c.is_hard);

  const makeFinal = async () => {
    const result = await action.run(() => api.finalise(plan.id));
    if (!result) return;
    setRanNow(result.checks);
    setTab("result");
    await onChange();
  };
  const reopen = async (reason: string) => {
    if (!(await action.run(() => api.reopenReview(plan.id, reason)))) return;
    await onChange();
    go({ page: "plan", id: plan.id, step: "review" });
  };

  return (
    <>
      <div className="row page-head">
        <div className="grow">
          <h1 className="big">
            {isFinal
              ? "Your plan is final"
              : failed.length
                ? `${plural(failed.length, "check")} did not pass`
                : "Ready to finish"}
          </h1>
          <p className="lead flush">
            {isFinal && `Version ${outputs[0]?.version ?? 1}. `}
            <PlanLine summary={summary} />
            {!isFinal && open > 0 && ` ${plural(open, "topic")} still open in Review.`}
          </p>
          {isFinal && timing.minutes !== null && (
            <p className="muted flush">
              It took {formatMinutes(timing.minutes)} from the start to the final plan, breaks included.
            </p>
          )}
        </div>
        {!isFinal && (
          <div className="row tight no-print">
            <TryButton plan={plan} from="finish" />
            <button className="b" disabled={action.busy} onClick={() => void makeFinal()}>
              {action.busy ? "Checking…" : "Make the plan final"}
            </button>
          </div>
        )}
      </div>
      <ErrorNote error={action.error ?? data.error} />

      {isFinal && (
        <div className="hand-over no-print">
          <HcmExport plan={plan} />
          <div className="stack">
            <Downloads planId={plan.id} outputs={outputs} onPrint={() => setPrinting(true)} printing={printing} />
            {reopening ? (
              <div className="c pad">
                <p>The plan opens again and you can change it. When you finish it again, it gets a new version.</p>
                <ReasonForm
                  placeholder="Why? e.g. the district counted two villages again"
                  submitLabel="Open the plan again"
                  busy={action.busy}
                  onSubmit={reopen}
                  onCancel={() => setReopening(false)}
                />
              </div>
            ) : (
              <div>
                <button className="q" onClick={() => setReopening(true)}>
                  Change the plan
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="no-print">
        <Checks plan={plan} checks={ranNow ?? checks} isNew={isFinal || ranNow !== null} />
        <div className="part-tabs" role="tablist" aria-label="Parts of the plan">
          {TABS.map(([key, name]) => (
            <button key={key} role="tab" id={`tab-${key}`} aria-selected={tab === key} onClick={() => setTab(key)}>
              {name}
            </button>
          ))}
        </div>
      </div>
      {TABS.filter(([key]) => printing || key === tab).map(([key, name]) => (
        <section key={key} role="tabpanel" aria-label={name} className="part">
          {printing && <h2>{name}</h2>}
          <Part tab={key} plan={plan} data={data.data as Loaded} printing={printing} />
        </section>
      ))}
    </>
  );
}

type Loaded = Awaited<ReturnType<typeof loadFinish>>;

/** "6,582 nets for 13,158 people, 6 teams, $14,936." */
function PlanLine({ summary }: { summary: PlanSummary }) {
  const currency = useCurrency();
  const total = (field: string) => summary.totals.find((t) => t.field === field)?.value;
  const [teams, cost] = [total("teams"), total("total_cost")];
  return (
    <>
      {formatNumber(total("nets"))} nets for {formatNumber(total("population"))} people
      {teams !== undefined && `, ${plural(teams, "team")}`}
      {cost !== undefined && `, ${formatMoney(cost, currency)}`}.
    </>
  );
}

function Part({ tab, plan, data, printing }: { tab: Tab; plan: Microplan; data: Loaded; printing: boolean }) {
  const masterData = useMasterData();
  const { summary, places, issues, rates, log, story, compared } = data;
  const notes = useMemo(() => notesByPlace(story), [story]);
  const changes = story.filter((entry) => entry.actions.length > 0);
  const kept = story.length - changes.length;
  const toCheck = stillToCheck(issues);

  switch (tab) {
    case "result":
      return (
        <div className="stack">
          <FirstAndNow summary={summary} isFinal={plan.status === "final"} />
          {compared && <p className="flush">{compared}</p>}
          {summary.totals.some((t) => t.field === "total_cost") && (
            <CostCard summary={summary} note={masterData?.note ?? null} />
          )}
          {summary.areas.length > 1 && <AreaTable summary={summary} />}
        </div>
      );
    case "changes":
      return (
        <div className="stack">
          {changes.length ? (
            <Answered story={changes} />
          ) : (
            <p className="muted flush">Nothing changed: the plan is as your data gave it.</p>
          )}
          {kept > 0 && (
            <p className="muted small flush">{plural(kept, "other question")} answered without a change of the plan.</p>
          )}
          {!printing && (
            <details className="c fold">
              <summary>The whole history ({plural(log.length, "step")})</summary>
              <History log={log} />
            </details>
          )}
        </div>
      );
    case "map":
      return <MapCard planId={plan.id} places={places} version={0} notes={notes} />;
    case "field":
      return toCheck.length ? (
        <ToCheck planId={plan.id} issues={toCheck} places={places} />
      ) : (
        <p className="muted">There is nothing to check on the ground.</p>
      );
    case "sites":
      return printing ? (
        <>
          {places
            .filter((p) => p.level === "site")
            .map((site) => (
              <SiteSheet key={site.id} site={site} places={places} />
            ))}
        </>
      ) : (
        <SiteSheets places={places} />
      );
    case "words":
      return <PlanWords words={planInWords(plan, summary, places, issues, rates)} />;
  }
}
