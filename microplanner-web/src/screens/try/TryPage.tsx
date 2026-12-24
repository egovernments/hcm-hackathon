// "Try it out" (L9, §6): other standard figures for this plan, and what they would give. Left, the figures; right,
// the result, worked out by the server in memory at every change. Scenarios are kept with the plan (only their
// figures); up to three are compared. The plan changes only on Apply or "Go ahead", which ask "Why?". Facts about places
// (area type, access, positions) are not tried out here: they are corrected on the site cards.

import { useMemo, useState } from "react";
import { api } from "../../api/client";
import type { Microplan } from "../../api/types";
import { ReasonForm } from "../../components/ReasonForm";
import { ErrorNote, Spinner, useAction, useLoad } from "../../components/ui";
import { changesOf, comparedScenarios, dropEdit, editsOf, setEdit, togglePicked, type Edit } from "../../lib/tryOut";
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
          <h1 className="big">Compare scenarios before finalising</h1>
          <p className="lead flush">
            Change the plan&apos;s figures and see the result at once. Keep a few as scenarios, compare them, and go
            ahead with one. <strong>The plan changes only when you apply.</strong>
          </p>
          <p className="muted small flush">
            Area types, roads and places are facts about each place, not figures: correct them on the site cards.
          </p>
        </div>
        <button className="q" onClick={leave}>
          Back to {stepName(back, plan.data_source).toLowerCase()}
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
  const [edits, setEdits] = useState<Edit[]>([]);
  const saved = useLoad(() => api.scenarios(plan.id), [plan.id]);
  // null: the newest three are compared; else those the user ticked
  const [picked, setPicked] = useState<string[] | null>(null);
  const keeping = useAction();
  // null: open by itself once there are two scenarios to compare; then as the user leaves it
  const [comparing, setComparing] = useState<boolean | null>(null);
  const [applying, setApplying] = useState(false);
  const action = useAction();
  const rates = figures.data?.rates;
  const changes = useMemo(() => (rates ? changesOf(edits, rates) : []), [edits, rates]);
  const result = useTried(plan.id, changes);

  if (!figures.data)
    return figures.error ? <ErrorNote error={figures.error} /> : <Spinner label="Loading the figures…" />;
  const { areas } = figures.data;
  const allRates = figures.data.rates;
  const scenarios = saved.data ?? [];
  const compared = comparedScenarios(scenarios, picked);

  const apply = async (reason: string) => {
    const done = await action.run(() => api.applyRates(plan.id, changes, reason));
    if (done) await onApplied();
  };

  return (
    <>
      <Scenarios
        scenarios={scenarios}
        compared={compared.map((s) => s.id)}
        canKeep={changes.length > 0}
        busy={keeping.busy}
        error={keeping.error ?? saved.error}
        onKeep={async (name) => {
          const kept = await keeping.run(() => api.saveScenario(plan.id, name, changes));
          if (kept) await saved.reload();
          return kept !== undefined;
        }}
        onLoad={(s) => setEdits(editsOf(s))}
        onDelete={(s) => {
          void keeping.run(() => api.deleteScenario(plan.id, s.id)).then(() => saved.reload());
        }}
        onToggleCompare={(s) => setPicked(togglePicked(scenarios, picked, s.id))}
      />
      {compared.length > 0 && (
        <details
          className="c figure-group gap-above"
          open={comparing ?? compared.length > 1}
          onToggle={(e) => setComparing((e.currentTarget as HTMLDetailsElement).open)}
        >
          <summary>
            <strong className="grow">Compare {plural(compared.length, "scenario")} side by side</strong>
            <span className="muted small">and go ahead with one</span>
          </summary>
          <CompareScenarios planId={plan.id} rates={allRates} scenarios={compared} onApplied={onApplied} />
        </details>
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
