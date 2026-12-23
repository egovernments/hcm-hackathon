// Up to three named sets of tried figures, kept in this browser tab only: load one, compare them side by side,
// delete one. Nothing is stored on the server; they are gone when the page closes.

import { useState } from "react";
import { api } from "../../api/client";
import type { Rate } from "../../api/types";
import { useCurrency } from "../../components/Currency";
import { ErrorNote, Spinner, useLoad } from "../../components/ui";
import { costFirst, formatAmount, formatChange, formatMoneyChange, isMoney } from "../../lib/money";
import { changesOf, compareRows, MAX_SCENARIOS, type Scenario } from "../../lib/tryOut";
import { plural } from "../../labels";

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

/** The totals now next to every scenario: the server works each one out, in memory. */
export function CompareScenarios({
  planId,
  rates,
  scenarios,
}: {
  planId: string;
  rates: Rate[];
  scenarios: Scenario[];
}) {
  const currency = useCurrency();
  const results = useLoad(
    () => Promise.all(scenarios.map((s) => api.tryRates(planId, changesOf(s.edits, rates)))),
    [planId, scenarios, rates],
  );
  if (results.error) return <ErrorNote error={results.error} />;
  if (!results.data) return <Spinner label="Working out every scenario…" />;
  const rows = costFirst(compareRows(results.data));
  return (
    <div className="c scroll">
      <table className="t" aria-label="Scenarios side by side">
        <thead>
          <tr>
            <th>Total</th>
            <th className="r">Now</th>
            {scenarios.map((s) => (
              <th key={s.name} className="r">
                {s.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.field}>
              <th scope="row">{row.label}</th>
              <td className="r">{formatAmount(row.now, row.unit, currency)}</td>
              {row.tried.map((v, i) => (
                <td key={scenarios[i]?.name ?? i} className="r">
                  {v === null ? "—" : formatAmount(v, row.unit, currency)}
                  {v !== null && v !== row.now && (
                    <span className="muted small block">
                      {isMoney(row.unit) ? formatMoneyChange(v - row.now, currency) : formatChange(v - row.now)}
                    </span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="muted pad flush">None of them changes a total.</p>}
    </div>
  );
}
