// Data hooks for the insights page.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FieldWatchService as S } from "../../services/fieldwatch/FieldWatchService.js";
import { notBuilt } from "../../services/errors.js";

const KEY = "insights";

/** null when the engine does not have the call. Asks often while an analysis runs, and each minute otherwise. */
export const useInsights = (status) =>
  useQuery({
    queryKey: [KEY, status],
    queryFn: async () => {
      try {
        return await S.insights(status);
      } catch (e) {
        if (notBuilt(e)) return null;
        throw e;
      }
    },
    refetchInterval: ({ state }) => (state.data === null ? false : state.data?.running ? 2_000 : 60_000),
  });

function useInsightChange(mutationFn) {
  const qc = useQueryClient();
  // Also after an error: someone else may have decided first.
  return useMutation({ mutationFn, onSettled: () => qc.invalidateQueries({ queryKey: [KEY] }) });
}

export const useRunInsights = () => useInsightChange(() => S.runInsights());
export const useDecideInsight = () => useInsightChange(({ id, ...body }) => S.decideInsight(id, body));
