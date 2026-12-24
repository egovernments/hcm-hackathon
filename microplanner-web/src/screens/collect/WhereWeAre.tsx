// A plan from the field without a step in the address: open the first thing that is still to do.

import { useEffect } from "react";
import { collectApi } from "../../api/collect";
import type { Microplan } from "../../api/types";
import { ErrorNote, Spinner, useLoad } from "../../components/ui";
import { firstStepOf } from "../../lib/collect";
import { hashOf } from "../../route";

export function WhereWeAre({ plan }: { plan: Microplan }) {
  const collection = useLoad(() => collectApi.collection(plan.id), [plan.id]);
  useEffect(() => {
    if (!collection.data) return;
    const step = firstStepOf(collection.data);
    // Replaced, not added: "back" in the browser must leave the plan and not come here again.
    window.location.replace(`#${hashOf({ page: "plan", id: plan.id, step })}`);
  }, [collection.data, plan.id]);
  return collection.error ? <ErrorNote error={collection.error} /> : <Spinner label="Opening the plan…" />;
}
