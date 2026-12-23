// Every vehicle for one site: trips and transport cost, allowed ones first and cheapest first; those the site's
// access does not allow are greyed with the reason. Choosing one shows what it would change before the user
// confirms it with a reason. The site card changes the number; a transport question answers with it.

import { useState } from "react";
import { api } from "../../api/client";
import type { TotalChange, VehicleOption } from "../../api/types";
import { ChangePreview } from "../../components/ChangePreview";
import { useCurrency } from "../../components/Currency";
import { ReasonForm } from "../../components/ReasonForm";
import { Chip, ErrorNote, Spinner, useAction, useLoad } from "../../components/ui";
import { codeLabel, formatNumber } from "../../labels";
import { formatMoney } from "../../lib/money";

export interface VehicleChoice {
  /** What choosing this vehicle would change. */
  preview: (vehicle: string) => Promise<TotalChange[]>;
  /** Choose it, with the user's reason. */
  confirm: (vehicle: string, reason: string) => Promise<unknown>;
}

/** `choice` empty: only to read. `version` loads the options again after a change. */
export function VehicleOptions({
  planId,
  siteId,
  choice,
  version = 0,
}: {
  planId: string;
  siteId: string;
  choice?: VehicleChoice;
  version?: unknown;
}) {
  const options = useLoad(() => api.vehicleOptions(planId, siteId), [planId, siteId], version);
  const [picked, setPicked] = useState<string | null>(null);
  const action = useAction();
  if (options.error) return <ErrorNote error={options.error} />;
  if (!options.data) return <Spinner label="Working out the vehicles…" />;
  const cheapest = options.data.find((o) => o.allowed)?.vehicle;

  const confirm = async (reason: string) => {
    if (!picked || !choice) return;
    const done = await action.run(() => choice.confirm(picked, reason));
    if (done !== undefined) {
      setPicked(null);
      await options.reload();
    }
  };

  return (
    <div className="stack tight">
      <div className="scroll">
        <table className="t" aria-label="Vehicle options">
          <thead>
            <tr>
              <th>Vehicle</th>
              <th className="r">Trips</th>
              <th className="r">Transport cost</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {options.data.map((o) => (
              <Option
                key={o.vehicle}
                option={o}
                cheapest={o.vehicle === cheapest}
                canChoose={Boolean(choice) && !action.busy}
                onChoose={() => setPicked(o.vehicle)}
              />
            ))}
          </tbody>
        </table>
      </div>
      {picked && choice && (
        <>
          <ChangePreview what={picked} load={() => choice.preview(picked)} />
          <ReasonForm
            key={picked}
            submitLabel={`Use ${codeLabel(picked).toLowerCase()}`}
            placeholder="Why? e.g. the district has a tricycle for this site"
            busy={action.busy}
            error={action.error}
            onSubmit={confirm}
            onCancel={() => setPicked(null)}
          />
        </>
      )}
    </div>
  );
}

function Option({
  option,
  cheapest,
  canChoose,
  onChoose,
}: {
  option: VehicleOption;
  cheapest: boolean;
  canChoose: boolean;
  onChoose: () => void;
}) {
  const currency = useCurrency();
  const classes = [option.allowed ? "" : "not-allowed", option.is_current ? "is-now" : ""].join(" ").trim();
  return (
    <tr className={classes || undefined}>
      <td>
        {codeLabel(option.vehicle)}
        {option.is_current && <span className="muted"> (now)</span>}
      </td>
      <td className="r">{option.trips === null ? "–" : formatNumber(option.trips)}</td>
      <td className="r">{option.transport_cost === null ? "–" : formatMoney(option.transport_cost, currency)}</td>
      <td>
        {!option.allowed ? (
          <span className="small">{option.reason ?? "not allowed here"}</span>
        ) : (
          <span className="row tight">
            {cheapest && <Chip tone="green">Cheapest</Chip>}
            {!option.is_current && canChoose && (
              <button className="q small" onClick={onChoose}>
                Use this
              </button>
            )}
          </span>
        )}
      </td>
    </tr>
  );
}
