// The data of a built plan, for the steps "First plan" and "Decisions".

import { useCallback, useEffect, useState } from "react";
import { api } from "../../api/client";
import type { Dashboard, Issue, Location, PlanSummary, Rate, StoryEntry } from "../../api/types";
import { useAction } from "../../components/ui";
import { ACCESS_CODES, AREA_TYPES } from "../../labels";

export interface PlanData {
  summary: PlanSummary;
  dashboard: Dashboard;
  places: Location[];
  issues: Issue[];
  rates: Rate[];
  vehicles: string[];
  /** The codes a user can choose from, per field: vehicles, access, area types. */
  codes: Record<string, string[]>;
  story: StoryEntry[];
}

const CHOICES: Record<string, string[]> = { transport_mode: [], access: ACCESS_CODES, residence_type: AREA_TYPES };

async function loadPlan(planId: string): Promise<PlanData> {
  const [summary, dashboard, places, issues, rates, mapping, story] = await Promise.all([
    api.plan(planId),
    api.dashboard(planId),
    api.allLocations(planId),
    api.issues(planId),
    api.rates(planId),
    api.mapping(planId), // only for the codes of "use your own vehicle", access and area type
    api.story(planId),
  ]);
  const codesOf = (field: string) => mapping.fields.find((f) => f.field === field)?.codes ?? [];
  const codes = Object.fromEntries(
    Object.entries(CHOICES).map(([field, known]) => [field, codesOf(field).length ? codesOf(field) : known]),
  );
  const vehicles = codes.transport_mode ?? [];
  return { summary, dashboard, places, issues, rates, vehicles, codes, story };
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
