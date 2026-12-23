// The data of a built plan, for the steps "First plan" and "Decisions".

import { useCallback, useEffect, useState } from "react";
import { api } from "../../api/client";
import type { Dashboard, Issue, Location, PlanSummary, Rate, StoryEntry } from "../../api/types";
import { useAction } from "../../components/ui";

export interface PlanData {
  summary: PlanSummary;
  dashboard: Dashboard;
  places: Location[];
  issues: Issue[];
  rates: Rate[];
  vehicles: string[];
  story: StoryEntry[];
}

async function loadPlan(planId: string): Promise<PlanData> {
  const [summary, dashboard, places, issues, rates, mapping, story] = await Promise.all([
    api.plan(planId),
    api.dashboard(planId),
    api.allLocations(planId),
    api.issues(planId),
    api.rates(planId),
    api.mapping(planId), // only for the vehicle codes of "use your own vehicle"
    api.story(planId),
  ]);
  const vehicles = mapping.fields.find((f) => f.field === "transport_mode")?.codes ?? [];
  return { summary, dashboard, places, issues, rates, vehicles, story };
}

export function usePlanData(planId: string) {
  const [data, setData] = useState<PlanData | null>(null);
  const { run, error } = useAction();
  const refresh = useCallback(async () => {
    const next = await run(() => loadPlan(planId));
    if (next) setData(next);
    return next;
  }, [run, planId]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { data, error, refresh };
}
