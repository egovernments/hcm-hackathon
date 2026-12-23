// Up to three named sets of tried figures, kept in this browser tab only: load one, compare them side by side,
// delete one. Nothing is stored on the server; they are gone when the page closes.

import { useState } from "react";
import { api } from "../../api/client";
import type { Rate } from "../../api/types";
import { useCurrency } from "../../components/Currency";
import { ReasonForm } from "../../components/ReasonForm";
import { ErrorNote, Spinner, useAction, useLoad } from "../../components/ui";
import { costFirst, formatAmount, formatChange, formatMoneyChange, isMoney } from "../../lib/money";
import { parseNumber } from "../../lib/parse";
import { changesOf, changeTone, cheapestScenario, compareRows, MAX_SCENARIOS, type Scenario } from "../../lib/tryOut";
import { plural, rateLabel } from "../../labels";

export function Scenarios({
  scenarios,
  canKeep,
  onKeep,
  onLoad,
  onDelete,
}: {
  scenarios: Scenario[];
  /** The figures on the left can be kept. */
  canKeep: boolean;
  onKeep: (name: string) => boolean;
  onLoad: (scenario: Scenario) => void;
  onDelete: (scenario: Scenario) => void;
}) {
  const [name, setName] = useState("");
  const full = scenarios.length >= MAX_SCENARIOS && !scenarios.some((s) => s.name === name.trim());
  return (
    <div className="c pad stack tight">
      <div className="row tight">
        <strong className="grow">Scenarios</strong>
        <span className="muted small">Kept in this browser tab only, up to {MAX_SCENARIOS}.</span>
      </div>
      {scenarios.length > 0 && (
        <ul className="scenarios list flush" aria-label="Scenarios">
          {scenarios.map((s) => (
            <li key={s.name} className="k blue">
              <button className="q small" onClick={() => onLoad(s)} title="Put these figures on the left">
                {s.name}
              </button>{" "}
              <span className="small">({plural(s.edits.length, "figure")})</span>{" "}
              <button className="q small" aria-label={`Delete ${s.name}`} onClick={() => onDelete(s)}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="row tight">
        <input
          className="i auto"
          placeholder="Name, e.g. Rainy season"
          aria-label="Scenario name"
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          className="s"
          disabled={!canKeep || !name.trim() || full}
          onClick={() => {
            if (onKeep(name)) setName("");
          }}
        >
          Keep these figures
        </button>
      </div>
      {full && <span className="muted small">Three are kept. Delete one to keep another.</span>}
    </div>
  );
}

/** The totals now next to every scenario, worked out by the server in memory. Each column says what the scenario
 * changes; the cheapest is marked; "Go ahead with this one" applies it with a reason. */
export function CompareScenarios({
  planId,
  rates,
  scenarios,
  onApplied,
}: {
  planId: string;
  rates: Rate[];
  scenarios: Scenario[];
  onApplied: () => Promise<void>;
}) {
  const currency = useCurrency();
  const action = useAction();
  const [goingWith, setGoingWith] = useState<Scenario | null>(null);
  const results = useLoad(
    () => Promise.all(scenarios.map((s) => api.tryRates(planId, changesOf(s.edits, rates)))),
    [planId, scenarios, rates],
  );
  if (results.error) return <ErrorNote error={results.error} />;
  if (!results.data) return <Spinner label="Working out every scenario…" />;
  const rows = costFirst(compareRows(results.data));
  const best = cheapestScenario(results.data);
  const goAhead = async (reason: string) => {
    if (!goingWith) return;
    const done = await action.run(() => api.applyRates(planId, changesOf(goingWith.edits, rates), reason));
    if (done) await onApplied();
  };

  return (
    <div className="c">
      <div className="scroll">
        <table className="t compare" aria-label="Scenarios side by side">
          <thead>
            <tr>
              <th>Total</th>
              <th className="r">Now</th>
              {scenarios.map((s, i) => (
                <th key={s.name} className={`r${i === best ? " best" : ""}`}>
                  {s.name}
                  {i === best && (
                    <span className="k green small block-chip" aria-label="lowest cost">
                      Lowest cost
                    </span>
                  )}
                </th>
              ))}
            </tr>
            <tr className="what-changes">
              <td className="muted small">What it changes</td>
              <td />
              {scenarios.map((s) => (
                <td key={s.name} className="r small">
                  <ScenarioChanges scenario={s} rates={rates} currency={currency} />
                </td>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.field} className={isMoney(row.unit) ? "money-row" : undefined}>
                <th scope="row">{row.label}</th>
                <td className="r">{formatAmount(row.now, row.unit, currency)}</td>
                {row.tried.map((v, i) => {
                  const diff = v === null ? 0 : v - row.now;
                  const tone = changeTone(row.unit, diff);
                  return (
                    <td key={scenarios[i]?.name ?? i} className={`r${i === best ? " best" : ""}`}>
                      {v === null ? "—" : formatAmount(v, row.unit, currency)}
                      {v !== null && diff !== 0 && (
                        <span className={`small block${tone ? ` ${tone}` : " muted"}`}>
                          {isMoney(row.unit) ? formatMoneyChange(diff, currency) : formatChange(diff)}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td />
              <td />
              {scenarios.map((s) => (
                <td key={s.name} className="r">
                  <button
                    className={goingWith?.name === s.name ? "b small" : "s small"}
                    disabled={action.busy}
                    onClick={() => setGoingWith(s)}
                  >
                    Go ahead with this one
                  </button>
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      {!rows.length && <p className="muted pad flush">None of them changes a total.</p>}
      {goingWith && (
        <div className="pad">
          <p className="flush">
            Apply <strong>{goingWith.name}</strong> to the plan: its{" "}
            {goingWith.edits.length === 1 ? "figure becomes" : `${goingWith.edits.length} figures become`} the
            plan&apos;s own, logged with your reason. The other scenarios are dropped.
          </p>
          <ReasonForm
            placeholder="Why this one? e.g. the programme confirmed these rates"
            submitLabel={action.busy ? "Applying…" : `Go ahead with ${goingWith.name}`}
            busy={action.busy}
            error={action.error}
            onSubmit={goAhead}
            onCancel={() => setGoingWith(null)}
          />
        </div>
      )}
    </div>
  );
}

/** "One net, delivered: $2.40 · Urban (HA Beta): 60": the figures a scenario changes, in short. */
function ScenarioChanges({
  scenario,
  rates,
  currency,
}: {
  scenario: Scenario;
  rates: Rate[];
  currency: string | null;
}) {
  return (
    <ul className="list flush">
      {scenario.edits.map((e) => {
        const rate = rates.find((r) => r.key === e.key);
        const value = parseNumber(e.text);
        const shown = e.toDefault
          ? "back to the usual"
          : value === null
            ? e.text
            : formatAmount(value, rate?.unit ?? null, currency);
        return (
          <li key={`${e.key}:${e.areaId ?? ""}`}>
            {rateLabel(e.key)}: <strong>{shown}</strong>
          </li>
        );
      })}
    </ul>
  );
}
