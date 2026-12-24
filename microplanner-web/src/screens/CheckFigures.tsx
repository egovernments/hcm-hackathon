// "Check the figures": before the first build, the key figures every number is made of, pre-filled from the
// standard figures and editable in one go. Later changes go through "Try it out".

import { useState } from "react";
import { api } from "../api/client";
import type { Microplan } from "../api/types";
import { useCurrency } from "../components/Currency";
import { ErrorNote, Spinner, useAction, useLoad } from "../components/ui";
import { Working } from "../components/Working";
import { changedFigures, keyFigures, tableOf } from "../lib/figures";
import { formatAmount } from "../lib/money";
import { go } from "../route";
import { codeLabel, rateLabel, unitLabel } from "../labels";

const NOTE = "Checked before the first build";

/** Under its group's title a figure of a table needs only its row: "Urban", "Truck (6 t)". */
function shortLabel(key: string): string {
  const row = tableOf(key) ? key.split(".")[1] : undefined;
  return row ? codeLabel(row) : rateLabel(key);
}

export function CheckFigures({
  plan,
  onBuild,
  building,
}: {
  plan: Microplan;
  onBuild: () => Promise<void>;
  building: boolean;
}) {
  const rates = useLoad(() => api.rates(plan.id), [plan.id]);
  const currency = useCurrency();
  const action = useAction();
  const [typed, setTyped] = useState<Record<string, string>>({});

  if (rates.error) return <ErrorNote error={rates.error} />;
  if (!rates.data) return <Spinner label="Loading the figures…" />;
  const groups = keyFigures(rates.data);
  const changes = changedFigures(rates.data, typed);

  const saveAndBuild = async () => {
    const saved = await action.run(async () => {
      for (const c of changes) await api.setRate(plan.id, c.key, c.value, null, NOTE);
      return true;
    });
    if (saved) await onBuild();
  };

  return (
    <div className="c pad">
      <h2 className="flush">Check the figures</h2>
      <p className="muted">
        Every number of the plan is made from these, taken from the standard figures. Change any that differ for this
        campaign; you can still compare other figures at the final check, before the plan becomes final.{" "}
        <button type="button" className="q small" onClick={() => go({ page: "masterData" })}>
          All standard figures
        </button>
      </p>
      {groups.map((g) => (
        <section key={g.title} className="gap-above" aria-label={g.title}>
          <h3 className="flush">{g.title}</h3>
          <div className="figure-grid">
            {g.rates.map((r) => (
              <label key={r.key} className="figure-row">
                <span>
                  {shortLabel(r.key)}
                  {r.unit && r.unit !== "money" && !tableOf(r.key) ? (
                    <span className="muted small"> ({unitLabel(r.unit)})</span>
                  ) : null}
                </span>
                <input
                  className="i narrow"
                  inputMode="decimal"
                  aria-label={rateLabel(r.key)}
                  placeholder={formatAmount(r.value, r.unit, currency)}
                  value={typed[r.key] ?? ""}
                  onChange={(e) => setTyped({ ...typed, [r.key]: e.target.value })}
                />
              </label>
            ))}
          </div>
        </section>
      ))}
      <ErrorNote error={action.error} />
      {(action.busy || building) && (
        <Working
          title="Building the plan…"
          detail="Every village and site is worked out, compared with the outside data and, if the server has them, with the buildings around each village. That can take up to a minute; you can stay on this page."
        />
      )}
      <button className="b gap-above" disabled={action.busy || building} onClick={() => void saveAndBuild()}>
        {action.busy || building
          ? "Building the plan…"
          : changes.length
            ? `Save ${changes.length} figure${changes.length === 1 ? "" : "s"} and build my first plan`
            : "Build my first plan"}
      </button>
    </div>
  );
}
