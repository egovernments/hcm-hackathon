// Step 9, "Final plan": the map first, then what changed since the first plan and why, what is still to check on the
// ground, the files, and HCM's file.

import { useMemo, useState } from "react";
import { api } from "../../api/client";
import type { Microplan } from "../../api/types";
import { ReasonForm } from "../../components/ReasonForm";
import { Chip, ErrorNote, Spinner, useAction, useLoad } from "../../components/ui";
import { useMasterData } from "../../components/Currency";
import { comparisonRows, comparisonSentence } from "../../lib/comparison";
import { planInWords } from "../../lib/planInWords";
import { notesByPlace } from "../../lib/story";
import { stillToCheck } from "../../lib/suggestions";
import { plural } from "../../labels";
import { go } from "../../route";
import { Answered } from "../decisions/Answered";
import { CostCard } from "./CostCard";
import { MapCard } from "../plan/Buildings";
import { AreaTable } from "../plan/Totals";
import { Downloads } from "./Downloads";
import { FirstAndNow } from "./FirstAndNow";
import { HcmExport } from "./HcmExport";
import { History } from "./History";
import { PlanWords } from "./PlanWords";
import { ToCheck } from "./ToCheck";

async function loadFinal(planId: string) {
  const [summary, places, issues, rates, log, story, outputs, dashboard, comparison, withoutPast] = await Promise.all([
    api.plan(planId),
    api.allLocations(planId),
    api.issues(planId),
    api.rates(planId),
    api.changeLog(planId),
    api.story(planId),
    api.outputs(planId),
    api.dashboard(planId),
    api.allComparison(planId),
    api.withoutPastData(planId),
  ]);
  const { villages } = comparisonRows(dashboard, comparison, withoutPast);
  const compared = comparisonSentence(villages, dashboard.gap_limit_percent);
  return { summary, places, issues, rates, log, story, outputs, compared };
}

export function FinalPlan({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  if (plan.status !== "final")
    return (
      <div className="c pad">
        <h2>The plan is not final yet</h2>
        <p>It becomes final when it passes the final check.</p>
        <button className="b" onClick={() => go({ page: "plan", id: plan.id, step: "check" })}>
          Go to the final check
        </button>
      </div>
    );
  return <Ready plan={plan} onChange={onChange} />;
}

function Ready({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const data = useLoad(() => loadFinal(plan.id), [plan.id], plan.status);
  const action = useAction();
  const [reopening, setReopening] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const masterData = useMasterData();
  const story = data.data?.story;
  const notes = useMemo(() => notesByPlace(story ?? []), [story]);

  if (!data.data) return data.error ? <ErrorNote error={data.error} /> : <Spinner label="Writing your plan…" />;
  const { summary, places, issues, rates, log, outputs, compared } = data.data;

  const changes = (story ?? []).filter((entry) => entry.actions.length > 0);
  const toCheck = stillToCheck(issues);
  const kept = (story ?? []).length - changes.length;

  const reopen = async (reason: string) => {
    const done = await action.run(() => api.reopenReview(plan.id, reason));
    if (!done) return;
    await onChange();
    go({ page: "plan", id: plan.id, step: "decisions" });
  };

  return (
    <>
      <div className="row page-head">
        <div className="grow">
          <h1 className="big">
            Your final plan <Chip tone="green">Version {outputs[0]?.version ?? 1}</Chip>
          </h1>
          <p className="lead flush">Click a place on the map to see its numbers, and what you changed there and why.</p>
        </div>
        <button className="s" onClick={() => window.print()}>
          Print / PDF
        </button>
        {!reopening && (
          <button className="q" onClick={() => setReopening(true)}>
            Change the plan
          </button>
        )}
      </div>
      {reopening && (
        <div className="c pad spaced">
          <p>The plan opens again and you can change it. After a new final check it gets a new version.</p>
          <ReasonForm
            placeholder="Why? e.g. the district counted two villages again"
            submitLabel="Open the plan again"
            busy={action.busy}
            error={action.error}
            onSubmit={reopen}
            onCancel={() => setReopening(false)}
          />
        </div>
      )}

      <MapCard planId={plan.id} places={places} version={0} notes={notes} />

      <h2 className="gap-above-lg">First plan and final plan</h2>
      <FirstAndNow summary={summary} />
      {compared && <p className="gap-above">{compared}</p>}

      {summary.totals.some((t) => t.field === "total_cost") && (
        <>
          <h2 className="gap-above-lg">What it costs</h2>
          <CostCard summary={summary} note={masterData?.note ?? null} />
        </>
      )}

      <h2 className="gap-above-lg">What you changed and why</h2>
      {changes.length ? (
        <Answered story={changes} />
      ) : (
        <p className="muted">Nothing: the plan is as your files gave it.</p>
      )}
      {kept > 0 && (
        <p className="muted small gap-above">{plural(kept, "other question")} answered without a change of the plan.</p>
      )}

      {toCheck.length > 0 && <ToCheck planId={plan.id} issues={toCheck} places={places} />}

      <h2 className="gap-above-lg">By health area</h2>
      <AreaTable summary={summary} />

      <div className="stack gap-above-lg">
        <Downloads planId={plan.id} outputs={outputs} />
        <HcmExport plan={plan} />
      </div>

      <h2 className="gap-above-lg">The plan in simple words</h2>
      <PlanWords words={planInWords(plan, summary, places, issues, rates)} />

      <div className="row gap-above-lg">
        <h2 className="grow flush">History</h2>
        <button className="q" aria-expanded={showLog} onClick={() => setShowLog(!showLog)}>
          {showLog ? "Hide" : `Show all ${log.length} steps`}
        </button>
      </div>
      {showLog && <History log={log} />}
    </>
  );
}
