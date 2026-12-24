// Scenarios kept with the plan (Ch 9.12): only their figures. Keep the figures on the left under a name, put a
// scenario's figures back on the left, pick up to three to compare, delete one. What they give is worked out
// again each time, so they never go stale.

import { useState } from "react";
import { api } from "../../api/client";
import type { Rate, RateChange, SavedScenario } from "../../api/types";
import { useCurrency } from "../../components/Currency";
import { ReasonForm } from "../../components/ReasonForm";
import { ErrorNote, Spinner, useAction, useLoad } from "../../components/ui";
import { costFirst, formatAmount, formatChange, formatMoneyChange, isMoney } from "../../lib/money";
import { changeTone, cheapestScenario, compareRows, MAX_COMPARED } from "../../lib/tryOut";
import { plural, rateLabel, when } from "../../labels";

export function Scenarios({
  scenarios,
  compared,
  canKeep,
  busy,
  error,
  onKeep,
  onLoad,
  onDelete,
  onToggleCompare,
}: {
  scenarios: SavedScenario[];
  /** The ids compared side by side. */
  compared: string[];
  /** The figures on the left can be kept. */
  canKeep: boolean;
  busy: boolean;
  error: unknown;
  onKeep: (name: string) => Promise<boolean>;
  onLoad: (scenario: SavedScenario) => void;
  onDelete: (scenario: SavedScenario) => void;
  onToggleCompare: (scenario: SavedScenario) => void;
}) {
  const [name, setName] = useState("");
  return (
    <div className="c pad stack tight">
      <div className="row tight">
        <strong className="grow">Scenarios</strong>
        <span className="muted small">Kept with the plan · tick up to {MAX_COMPARED} to compare</span>
      </div>
      {scenarios.length > 0 && (
        <ul className="scenarios list flush" aria-label="Scenarios">
          {scenarios.map((s) => (
            <li key={s.id} className={`k ${s.applied_at ? "green" : "blue"}`}>
              <input
                type="checkbox"
                aria-label={`Compare ${s.name}`}
                checked={compared.includes(s.id)}
                disabled={!compared.includes(s.id) && compared.length >= MAX_COMPARED}
                onChange={() => onToggleCompare(s)}
              />{" "}
              <button className="q small" onClick={() => onLoad(s)} title="Put these figures on the left">
                {s.name}
              </button>{" "}
              <span className="small">
                ({plural(s.changes.length, "figure")}
                {s.applied_at ? ` · applied ${when(s.applied_at)}` : ` · kept ${when(s.updated_at)}`})
              </span>{" "}
              <button className="q small" aria-label={`Delete ${s.name}`} disabled={busy} onClick={() => onDelete(s)}>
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
          disabled={!canKeep || !name.trim() || busy}
          onClick={() => {
            void onKeep(name).then((kept) => kept && setName(""));
          }}
        >
          {scenarios.some((s) => s.name === name.trim()) ? "Replace its figures" : "Keep these figures"}
        </button>
      </div>
      <ErrorNote error={error} />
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
  scenarios: SavedScenario[];
  onApplied: () => Promise<void>;
}) {
  const currency = useCurrency();
  const action = useAction();
  const [goingWith, setGoingWith] = useState<SavedScenario | null>(null);
  const results = useLoad(
    () => Promise.all(scenarios.map((s) => api.tryRates(planId, s.changes))),
    [planId, scenarios],
  );
  if (results.error) return <ErrorNote error={results.error} />;
  if (!results.data) return <Spinner label="Working out every scenario…" />;
  const rows = costFirst(compareRows(results.data));
  const best = cheapestScenario(results.data);
  const goAhead = async (reason: string) => {
    if (!goingWith) return;
    const done = await action.run(() => api.applyScenario(planId, goingWith.id, reason));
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
                <th key={s.id} className={`r${i === best ? " best" : ""}`}>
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
                <td key={s.id} className="r small">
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
                    <td key={scenarios[i]?.id ?? i} className={`r${i === best ? " best" : ""}`}>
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
                <td key={s.id} className="r">
                  <button
                    className={goingWith?.id === s.id ? "b small" : "s small"}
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
            {goingWith.changes.length === 1 ? "figure becomes" : `${goingWith.changes.length} figures become`} the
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
  scenario: SavedScenario;
  rates: Rate[];
  currency: string | null;
}) {
  return (
    <ul className="list flush">
      {scenario.changes.map((c: RateChange) => {
        const unit = rates.find((r) => r.key === c.key)?.unit ?? null;
        return (
          <li key={`${c.key}:${c.location_id ?? ""}`}>
            {rateLabel(c.key)}:{" "}
            <strong>{c.value === null ? "back to the usual" : formatAmount(c.value, unit, currency)}</strong>
          </li>
        );
      })}
    </ul>
  );
}
