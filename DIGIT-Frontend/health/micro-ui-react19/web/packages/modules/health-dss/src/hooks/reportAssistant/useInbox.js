import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { expectReport, pollDelay } from "../../services/reportAssistant/notifications";
import { session } from "../../services/reportAssistant/reportService";

const CONTEXTS_FRESH_MS = 300000;
const EXPECTED = ["HCM_RA_EXPECTED_REPORT"];

/** The campaigns the user may report on, asked for once for every part of the dashboard that needs them. */
export const useContexts = (client, tenantId) => {
  const { data, error, isLoading, refetch } = useQuery({
    queryKey: ["HCM_RA_CONTEXTS", tenantId, session().user?.uuid],
    queryFn: () => client.contexts(tenantId),
    staleTime: CONTEXTS_FRESH_MS,
    retry: false,
  });
  return { data, error, loading: isLoading, reload: refetch };
};

/**
 * The user's notifications, one list for the whole dashboard. Only the caller that gives
 * `pollSeconds` asks for them again and again, so there is one poll however many use the list.
 */
const useInbox = (client, tenantId, pollSeconds) => {
  const cache = useQueryClient();
  const { data: expected } = useQuery({ queryKey: EXPECTED, queryFn: () => null, enabled: false, initialData: null });
  const { data, refetch } = useQuery({
    queryKey: ["HCM_RA_INBOX", tenantId, session().user?.uuid],
    queryFn: () => client.notifications(tenantId),
    retry: false,
    refetchInterval: pollSeconds ? (query) => pollDelay(query.state.data?.notifications, expected, pollSeconds, Date.now()) : false,
    refetchIntervalInBackground: true,
  });
  const expect = useCallback((runId) => cache.setQueryData(EXPECTED, expectReport(runId, Date.now())), [cache]);
  return { data, reload: refetch, expect };
};

export default useInbox;
