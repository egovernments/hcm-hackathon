// Around the questions of "Decisions" and "Suggestions": what the map needs, why a plan can't be changed now, and
// what the last click did.

import { useMemo, type ReactNode } from "react";
import type { Microplan } from "../../api/types";
import { ErrorNote } from "../../components/ui";
import { go } from "../../route";
import type { PlanData } from "../plan/planData";
import { PlacesOnMap } from "../plan/PositionFields";
import { BeforeAfter } from "../plan/Totals";
import { BuildingsCredit } from "./buildingsCredit";
import type { Review } from "./useReview";

export function ReviewFrame({ review, data, children }: { review: Review; data: PlanData; children: ReactNode }) {
  const { places } = data;
  const { outlines, credit } = review;
  const world = useMemo(() => ({ places, outlines }), [places, outlines]);
  return (
    <PlacesOnMap.Provider value={world}>
      <BuildingsCredit.Provider value={credit}>{children}</BuildingsCredit.Provider>
    </PlacesOnMap.Provider>
  );
}

/** A final plan, or one that is older than its files, can only be read. */
export function ReadOnlyNote({ plan }: { plan: Microplan }) {
  return (
    <div className="note info spaced">
      {plan.status === "final" ? (
        <strong>This plan is final. To change it, open it again on the Final plan page.</strong>
      ) : (
        <>
          <strong>
            {plan.data_source === "collect" ? "The answers" : "The files"} changed since this plan was made.
          </strong>{" "}
          <button className="q" onClick={() => go({ page: "plan", id: plan.id, step: "places" })}>
            Make it again
          </button>
        </>
      )}
    </div>
  );
}

export function LastChange({
  review,
  data,
  onUndo,
}: {
  review: Review;
  data: PlanData;
  onUndo: (issueId: string) => void;
}) {
  const { saved, editable, busy } = review;
  const id = saved?.issueId;
  const canUndo = editable && data.story.some((e) => e.issue_id === id && e.can_undo);
  return (
    <>
      <ErrorNote error={review.error} />
      {saved && (
        <div className="note ok rise spaced" role="status">
          <div className="row">
            <strong className="grow">{saved.what}</strong>
            {id && canUndo && (
              <button className="s" disabled={busy} onClick={() => onUndo(id)}>
                Undo
              </button>
            )}
          </div>
          <BeforeAfter before={saved.before} after={data.summary.totals} />
        </div>
      )}
    </>
  );
}
