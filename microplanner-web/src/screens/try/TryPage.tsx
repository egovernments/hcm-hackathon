// "Try it out" (L9, §6): other standard figures for this plan, and what they would give. Left, the figures; right,
// the result, worked out by the server in memory at every change. Up to three scenarios stay in this tab. Nothing
// is stored until Apply, which asks "Why?" and makes every tried figure a rate of the plan. Facts about places
// (area type, access, positions) are not tried out here: they are corrected on the site cards.

import { useMemo, useState } from "react";
import { api } from "../../api/client";
import type { Microplan } from "../../api/types";
import { useMasterData } from "../../components/Currency";
import { ReasonForm } from "../../components/ReasonForm";
import { ErrorNote, Spinner, useAction, useLoad } from "../../components/ui";
import { changesOf, dropEdit, keepScenario, setEdit, type Edit, type Scenario } from "../../lib/tryOut";
import { plural } from "../../labels";
import { go, stepName, type Step } from "../../route";
import { FigureList } from "./FigureList";
import { CompareScenarios, Scenarios } from "./Scenarios";
import { TryResult } from "./TryResult";
import { useTried } from "./useTried";

async function loadFigures(planId: string) {
  const [rates, areas] = await Promise.all([api.rates(planId), api.allLocations(planId, { level: "health_area" })]);
  return { rates, areas };
}

export function TryPage({
  plan,
  from,
  onChange,
}: {
  plan: Microplan;
  /** The step to go back to; empty: First plan. */
  from: Step | null;
  onChange: () => Promise<void>;
}) {
  const back: Step = from ?? "plan";
  const leave = () => go({ page: "plan", id: plan.id, step: back });
  const open = plan.status === "issue_review";
  return (
    <>
      <div className="row page-head">
        <div className="grow">
          <h1 className="big">Try it out</h1>
          <p className="lead flush">
            Try other figures for this plan: a team covers fewer households, a truck costs more, a net is cheaper. The
            plan is worked out again at once. <strong>Nothing is stored until you apply.</strong>
          </p>
        </div>
        <button className="q" onClick={leave}>
          Back to {stepName(back).toLowerCase()}
        </button>
      </div>
      {open ? (
        <Sandbox
          plan={plan}
          onApplied={async () => {
            await onChange();
            leave();
          }}
        />
      ) : (
        <p className="note">
          {plan.status === "final"
            ? "This plan is final. To try other figures, open it again on the Final plan page."
            : "Figures can be tried once the plan is built: finish the files and places first."}
        </p>
      )}
    </>
  );
}

function Sandbox({ plan, onApplied }: { plan: Microplan; onApplied: () => Promise<void> }) {
  const figures = useLoad(() => loadFigures(plan.id), [plan.id]);
  const masterData = useMasterData();
  const [edits, setEdits] = useState<Edit[]>([]);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [comparing, setComparing] = useState(false);
  const [applying, setApplying] = useState(false);
  const action = useAction();
  const rates = figures.data?.rates;
  const changes = useMemo(() => (rates ? changesOf(edits, rates) : []), [edits, rates]);
  const result = useTried(plan.id, changes);

  if (!figures.data)
    return figures.error ? <ErrorNote error={figures.error} /> : <Spinner label="Loading the figures…" />;
  const { areas } = figures.data;
  const allRates = figures.data.rates;

  const apply = async (reason: string) => {
    const done = await action.run(() => api.applyRates(plan.id, changes, reason));
    if (done) await onApplied();
  };

  return (
    <>
      {masterData?.note && <p className="note spaced">{masterData.note}</p>}
      <p className="muted small">
        Area types, roads and places are facts about each place, not figures to try: correct them on the site cards,
        with a reason.
      </p>
      <Scenarios
        scenarios={scenarios}
        canKeep={changes.length > 0}
        onKeep={(name) => {
          const next = keepScenario(scenarios, { name, edits });
          if (next) setScenarios(next);
          return next !== null;
        }}
        onLoad={(s) => setEdits(s.edits)}
        onDelete={(s) => setScenarios(scenarios.filter((x) => x.name !== s.name))}
      />
      {scenarios.length > 0 && (
        <div className="gap-above">
          <button className="s" aria-expanded={comparing} onClick={() => setComparing(!comparing)}>
            {comparing ? "Hide the comparison" : `Compare ${plural(scenarios.length, "scenario")} side by side`}
          </button>
          {comparing && (
            <div className="gap-above">
              <CompareScenarios planId={plan.id} rates={allRates} scenarios={scenarios} />
            </div>
          )}
        </div>
      )}

      <div className="try-grid gap-above-lg">
        <div>
          <h2 className="flush spaced">The figures of this plan</h2>
          <FigureList
            rates={allRates}
            areas={areas}
            edits={edits}
            onEdit={(edit) => setEdits((list) => setEdit(list, edit))}
            onDrop={(edit) => setEdits((list) => dropEdit(list, edit))}
          />
        </div>
        <div className="try-result">
          <h2 className="flush spaced">What it gives</h2>
          <TryResult tried={result.tried} loading={result.loading} error={result.error} anything={changes.length > 0} />
          <div className="c pad gap-above">
            <p className="flush">
              {changes.length
                ? `${plural(changes.length, "figure")} tried. Apply them to the plan, or reset.`
                : "No figure tried yet."}
            </p>
            {applying ? (
              <ReasonForm
                placeholder="Why? e.g. the programme confirmed the allowance for this year"
                submitLabel={action.busy ? "Applying…" : `Apply ${plural(changes.length, "figure")} to the plan`}
                disabled={!changes.length}
                busy={action.busy}
                error={action.error}
                onSubmit={apply}
                onCancel={() => setApplying(false)}
              />
            ) : (
              <div className="row tight gap-above">
                <button className="b" disabled={!changes.length} onClick={() => setApplying(true)}>
                  Apply…
                </button>
                <button className="q" disabled={!edits.length} onClick={() => setEdits([])}>
                  Reset
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
