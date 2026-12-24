// The checks of the engine in one line, and all of them on demand. A check that stops the plan is always open.

import { useState } from "react";
import type { Check, Microplan } from "../../api/types";
import { Chip } from "../../components/ui";
import { CHECK_NAMES, checkWords } from "../../lib/checks";
import { formatValue } from "../../lib/format";
import { plural, when, type Tone } from "../../labels";
import { go, stepName } from "../../route";

const FAILURES_SHOWN = 10;

export function Checks({
  plan,
  checks,
  isNew,
}: {
  plan: Microplan;
  checks: Check[];
  /** False: the results of an earlier version say nothing about a plan that was opened again. */
  isNew: boolean;
}) {
  const [open, setOpen] = useState(false);
  const byName = new Map(checks.map((c) => [c.check_name, c]));
  const names = [...CHECK_NAMES, ...checks.map((c) => c.check_name).filter((n) => !CHECK_NAMES.includes(n))];
  const failed = checks.filter((c) => !c.passed && c.is_hard).length;
  const warnings = checks.filter((c) => !c.passed && !c.is_hard).length;
  const known = isNew && checks.length > 0;
  const show = open || (known && failed > 0);

  return (
    <div className={`note spaced ${!known ? "info" : failed ? "stop" : "ok"}`}>
      <div className="row tight">
        <span className="grow">
          {known ? (
            <strong>
              {checks.filter((c) => c.passed).length} of {plural(checks.length, "check")} passed
              {warnings > 0 && `, ${plural(warnings, "warning")}`}.
            </strong>
          ) : (
            <>
              “Make the plan final” runs {plural(CHECK_NAMES.length, "check")} first.
              {checks.length > 0 && ` The last run was ${when(checks[0]?.ran_at ?? "")}, for an earlier version.`}
            </>
          )}
        </span>
        {!(known && failed > 0) && (
          <button className="q small" aria-expanded={show} onClick={() => setOpen(!open)}>
            {show ? "Hide the checks" : "See the checks"}
          </button>
        )}
      </div>
      {show && (
        <ul className="answers">
          {names.map((name) => (
            <Row key={name} plan={plan} name={name} check={known ? byName.get(name) : undefined} />
          ))}
        </ul>
      )}
    </div>
  );
}

function verdict(check: Check | undefined): { word: string; tone: Tone } {
  if (!check) return { word: "Not checked yet", tone: "grey" };
  if (check.passed) return { word: "✓ Passed", tone: "green" };
  return check.is_hard ? { word: "Not passed", tone: "red" } : { word: "Warning", tone: "amber" };
}

function Row({ plan, name, check }: { plan: Microplan; name: string; check: Check | undefined }) {
  const words = checkWords(name);
  const { word, tone } = verdict(check);
  const failures = check?.failures ?? [];
  return (
    <li className="divided">
      <div className="row tight">
        <span className="grow">
          <strong>{words.name}</strong>
          {words.what && <span className="muted small block">{words.what}</span>}
        </span>
        <Chip tone={tone}>{word}</Chip>
      </div>
      {check && !check.passed && (
        <div className="small">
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
          {plan.status !== "final" && (
            <button className="q small" onClick={() => go({ page: "plan", id: plan.id, step: words.fixAt })}>
              Put it right in “{stepName(words.fixAt, plan.data_source)}”
            </button>
          )}
        </div>
      )}
    </li>
  );
}
