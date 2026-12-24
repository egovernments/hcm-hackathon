// Step 8, "Final check": only the checks of the engine. When every one that matters passes, the plan is final.

import { useState } from "react";
import { api } from "../../api/client";
import type { Check, Microplan } from "../../api/types";
import { Chip, ErrorNote, Spinner, useAction, useLoad } from "../../components/ui";
import { CHECK_NAMES, checkWords } from "../../lib/checks";
import { formatValue } from "../../lib/format";
import { stillToCheck } from "../../lib/suggestions";
import { plural, when, type Tone } from "../../labels";
import { go, stepName } from "../../route";
import { TryButton } from "../try/TryButton";

export function FinalCheck({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const data = useLoad(() => api.checks(plan.id), [plan.id], plan.status);
  const issues = useLoad(() => api.issues(plan.id), [plan.id]);
  const action = useAction();
  const [ranNow, setRanNow] = useState(false);

  if (!data.data) return data.error ? <ErrorNote error={data.error} /> : <Spinner label="Loading the checks…" />;
  const checks = data.data;
  const toCheck = stillToCheck(issues.data ?? []).length;
  const isFinal = plan.status === "final";
  const failed = checks.filter((c) => !c.passed && c.is_hard);
  // Results of an earlier run say nothing about a plan that was opened again: show them, but as old.
  const old = checks.length > 0 && !isFinal && !ranNow;
  const byName = new Map(checks.map((c) => [c.check_name, c]));
  const names = [...CHECK_NAMES, ...checks.map((c) => c.check_name).filter((n) => !CHECK_NAMES.includes(n))];

  const run = async () => {
    const result = await action.run(() => api.finalise(plan.id));
    if (!result) return;
    setRanNow(true);
    data.setData(result.checks);
    await onChange();
  };

  return (
    <>
      <h1 className="big">
        {isFinal
          ? "All checks passed ✓"
          : ranNow && failed.length
            ? `${plural(failed.length, "check")} did not pass`
            : "Final check"}
      </h1>
      <p className="lead">
        {isFinal
          ? "The plan is final and its files are ready."
          : ranNow && failed.length
            ? "Go to the step next to it, put it right, and check again."
            : "The engine checks the whole plan. If everything that matters passes, the plan becomes final."}
      </p>
      {!isFinal && (
        <div className="row spaced">
          <button className="b" disabled={action.busy} onClick={() => void run()}>
            {action.busy ? "Checking…" : checks.length ? "Check again" : "Run the final check"}
          </button>
          <TryButton plan={plan} from="check" />
          {old && (
            <span className="muted small">Below is the result of the last run, {when(checks[0]?.ran_at ?? "")}.</span>
          )}
        </div>
      )}
      <ErrorNote error={action.error ?? data.error} />
      {toCheck > 0 && (
        <p className="note info">
          {plural(toCheck, "suggestion")} still to check on the ground. This does not stop the plan: the final plan
          lists {toCheck === 1 ? "it" : "them"}.{" "}
          <button className="q" onClick={() => go({ page: "plan", id: plan.id, step: "suggestions" })}>
            See the suggestions
          </button>
        </p>
      )}

      <div className="c pad">
        <ul className="answers">
          {names.map((name) => (
            <Row key={name} plan={plan} name={name} check={byName.get(name)} />
          ))}
        </ul>
      </div>

      <div className="row page-foot">
        {isFinal ? (
          <button className="b" onClick={() => go({ page: "plan", id: plan.id, step: "final" })}>
            See the final plan
          </button>
        ) : (
          <button className="s" onClick={() => go({ page: "plan", id: plan.id, step: "decisions" })}>
            Back to the decisions
          </button>
        )}
      </div>
    </>
  );
}

function verdict(check: Check | undefined): { word: string; tone: Tone } {
  if (!check) return { word: "Not checked yet", tone: "grey" };
  if (check.passed) return { word: "✓ Passed", tone: "green" };
  return check.is_hard ? { word: "Not passed", tone: "red" } : { word: "Warning", tone: "amber" };
}

const FAILURES_SHOWN = 10;

function Row({ plan, name, check }: { plan: Microplan; name: string; check: Check | undefined }) {
  const words = checkWords(name);
  const { word, tone } = verdict(check);
  const [open, setOpen] = useState(false);
  const failures = check?.failures ?? [];
  const show = open || (check !== undefined && !check.passed && check.is_hard);
  return (
    <li className="divided">
      <div className="row tight">
        <span className="grow">
          <strong>{words.name}</strong>
          {words.what && <span className="muted small block">{words.what}</span>}
        </span>
        {check && (failures.length > 0 || check.expected !== null) && (
          <button className="q small" aria-expanded={show} onClick={() => setOpen(!open)}>
            Details
          </button>
        )}
        <Chip tone={tone}>{word}</Chip>
      </div>
      {check && show && (
        <div className="small rise">
          Expected {formatValue(check.expected)}, found {formatValue(check.actual)}.
          {failures.length > 0 && (
            <ul className="list">
              {failures.slice(0, FAILURES_SHOWN).map((f, i) => (
                <li key={i}>{typeof f === "string" ? f : formatValue(f)}</li>
              ))}
              {failures.length > FAILURES_SHOWN && (
                <li className="muted">and {failures.length - FAILURES_SHOWN} more</li>
              )}
            </ul>
          )}
        </div>
      )}
      {check && !check.passed && plan.status !== "final" && (
        <button className="q small" onClick={() => go({ page: "plan", id: plan.id, step: words.fixAt })}>
          Put it right in “{stepName(words.fixAt, plan.data_source)}”
        </button>
      )}
    </li>
  );
}
