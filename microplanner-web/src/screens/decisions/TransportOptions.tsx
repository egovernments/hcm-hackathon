// Under a transport question: every vehicle for the site, with its trips and cost. Choosing one answers the
// question with it, after showing what it would change.

import { useState } from "react";
import { api } from "../../api/client";
import type { Answer, Issue } from "../../api/types";
import type { Decision } from "../../lib/issues";
import { VehicleOptions } from "../plan/VehicleOptions";

export function TransportOptions({
  planId,
  issue,
  onDecide,
}: {
  planId: string;
  issue: Issue;
  onDecide: (decision: Decision, answer?: Answer) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const siteId = issue.location_id;
  if (!siteId) return null;
  return (
    <div className="spaced">
      <button className="q small" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide the vehicles" : "Compare every vehicle"}
      </button>
      {open && (
        <div className="gap-above rise">
          <VehicleOptions
            planId={planId}
            siteId={siteId}
            choice={{
              preview: async (vehicle) =>
                (await api.previewDecision(planId, issue.id, "edited", { value: vehicle })).totals,
              confirm: async (vehicle, reason) => {
                await onDecide("edited", { note: reason, edit: { value: vehicle } });
                return true;
              },
            }}
          />
        </div>
      )}
    </div>
  );
}
