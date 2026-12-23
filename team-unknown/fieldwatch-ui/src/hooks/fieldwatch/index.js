// Data hooks over FieldWatchService. Query keys are shared so a change from
// one screen (or a live event) refreshes every view that shows it.

import { useEffect, useRef, useState } from "react";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FieldWatchService as S } from "../../services/fieldwatch/FieldWatchService.js";
import { openStream } from "../../services/fieldwatch/stream.js";
import { isStatus, notBuilt } from "../../services/errors.js";
import { USE_MOCK, apiBase } from "../../services/http.js";

export const keys = {
  me: ["me"],
  health: ["health"],
  demoUsers: ["demo-users"],
  flags: (filters) => ["flags", filters],
  flag: (id) => ["flag", String(id)],
  activity: (id) => ["activity", String(id)],
  summary: ["summary"],
  areas: ["areas"],
  replay: ["replay"],
  rules: ["rules"],
  ruleVersions: (id) => ["rule-versions", id],
  suggestions: ["suggestions"],
  metrics: ["metrics"],
  brief: ["brief"],
  dayAdvice: ["day-advice"],
};

/**
 * Calls the engine may not have built yet resolve to null instead of failing,
 * so a screen can say "not built yet" and carry on (see notBuilt).
 */
const optional = (fn) => async (...args) => {
  try {
    return await fn(...args);
  } catch (e) {
    if (notBuilt(e)) return null;
    throw e;
  }
};

/** True when the query answered and the engine does not have the call yet. */
export const isMissing = (query) => query.isSuccess && query.data === null;

/** A call the engine does not have stays missing until the page reloads: no refetch on every visit. */
const missingStays = { staleTime: (query) => (query.state.data === null ? Infinity : 0) };

/** Refetch a query unless it already found the call missing. */
const refresh = (qc, queryKey) => {
  if (qc.getQueryData(queryKey) !== null) qc.invalidateQueries({ queryKey });
};

/** Refresh everything a flag change can affect. */
export function invalidateFlagViews(qc, id) {
  qc.invalidateQueries({ queryKey: ["flags"] });
  qc.invalidateQueries({ queryKey: keys.summary });
  refresh(qc, keys.metrics);
  refresh(qc, keys.brief);
  refresh(qc, keys.rules);
  refresh(qc, keys.suggestions);
  qc.invalidateQueries({ queryKey: ["activity"] });
  if (id != null) qc.invalidateQueries({ queryKey: keys.flag(id) });
}

// ---------------------------------------------------------------- session

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: async () => {
      try {
        return await S.me();
      } catch (e) {
        if (isStatus(e, 401)) return null;
        throw e;
      }
    },
    staleTime: Infinity,
  });
}

/** The engine's own state, checked every 15 s. Off for the mocks, and on another origin, where the engine does not allow /health. */
export const useHealth = () =>
  useQuery({ queryKey: keys.health, queryFn: S.health, enabled: !USE_MOCK && !apiBase(), refetchInterval: 15_000 });

export const useDemoUsers = () => useQuery({ queryKey: keys.demoUsers, queryFn: S.demoUsers, staleTime: Infinity, enabled: USE_MOCK });

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (who) => S.login(who),
    onSuccess: (me) => {
      qc.clear();
      qc.setQueryData(keys.me, me);
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => S.logout(),
    onSettled: () => {
      qc.clear();
      qc.setQueryData(keys.me, null);
    },
  });
}

// ------------------------------------------------------------------ flags

export function useFlagList(filters) {
  return useInfiniteQuery({
    queryKey: keys.flags(filters),
    queryFn: ({ pageParam }) => S.flags(filters, pageParam),
    initialPageParam: undefined,
    getNextPageParam: (last) => last.next_cursor || undefined,
    placeholderData: keepPreviousData,
  });
}

export const useFlag = (id) => useQuery({ queryKey: keys.flag(id), queryFn: () => S.flag(id), enabled: id != null });
export const useActivity = (id) => useQuery({ queryKey: keys.activity(id), queryFn: () => S.activity(id), enabled: id != null });
export const useSummary = () => useQuery({ queryKey: keys.summary, queryFn: S.summary });
export const useAreas = () => useQuery({ queryKey: keys.areas, queryFn: optional(S.areas), staleTime: Infinity });

export function useTransition(id) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body) => S.transition(id, body),
    onSuccess: (flag) => {
      qc.setQueryData(keys.flag(id), flag);
      invalidateFlagViews(qc);
    },
    onError: (e) => {
      if (isStatus(e, 409) || isStatus(e, 403)) qc.invalidateQueries({ queryKey: keys.flag(id) });
    },
  });
}

export function useUpdateContext(id) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rowVersion, context }) => S.updateContext(id, rowVersion, context),
    onSuccess: (flag) => {
      qc.setQueryData(keys.flag(id), flag);
      invalidateFlagViews(qc);
    },
    onError: (e) => {
      if (isStatus(e, 409) || isStatus(e, 403)) qc.invalidateQueries({ queryKey: keys.flag(id) });
    },
  });
}

// ------------------------------------------------------------ live/replay

export const useReplay = () => useQuery({ queryKey: keys.replay, queryFn: optional(S.replay), ...missingStays });

export function useReplayControl() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ command, speed }) => S.controlReplay(command, speed),
    onSuccess: (state, { command }) => {
      qc.setQueryData(keys.replay, state);
      if (command === "RESET") qc.invalidateQueries();
    },
  });
}

/** Campaign "now" as an ISO string, from the replay clock. */
export const useCampaignNow = () => useReplay().data?.now || null;

/**
 * Listen to GET /api/stream while signed in. Flag events refresh the views
 * that show the flag (batched, so a fast replay does not flood the API);
 * clock events update the replay state. Without a stream (dropped, or not
 * built yet), refresh every 15 s. Returns "connecting", "live", "retrying"
 * or "polling".
 */
export function useLiveUpdates(enabled) {
  const qc = useQueryClient();
  const [status, setStatus] = useState("connecting");
  const pending = useRef({ ids: new Set(), timer: null });

  useEffect(() => {
    if (!enabled) return undefined;
    const flushSoon = () => {
      if (pending.current.timer) return;
      pending.current.timer = setTimeout(() => {
        const ids = [...pending.current.ids];
        pending.current.ids.clear();
        pending.current.timer = null;
        invalidateFlagViews(qc);
        ids.forEach((id) => qc.invalidateQueries({ queryKey: keys.flag(id) }));
      }, 400);
    };
    const stop = openStream(
      ({ type, data }) => {
        if (type === "clock") qc.setQueryData(keys.replay, data);
        if (type === "flag") {
          pending.current.ids.add(data.id);
          flushSoon();
        }
        if (type === "reset") qc.invalidateQueries();
      },
      setStatus,
    );
    return () => {
      stop();
      clearTimeout(pending.current.timer);
      pending.current.timer = null;
    };
  }, [enabled, qc]);

  const live = status === "live";
  useEffect(() => {
    if (!enabled || live) return undefined;
    const poll = setInterval(() => {
      invalidateFlagViews(qc);
      refresh(qc, keys.replay);
    }, 15000);
    return () => clearInterval(poll);
  }, [enabled, live, qc]);

  return status;
}

// ------------------------------------------------------- rules and tuning

export const useRules = () => useQuery({ queryKey: keys.rules, queryFn: optional(S.rules), ...missingStays });
export const useRuleVersions = (ruleId, enabled = true) =>
  useQuery({ queryKey: keys.ruleVersions(ruleId), queryFn: optional(() => S.ruleVersions(ruleId)), enabled: !!ruleId && enabled, ...missingStays });
export const useSuggestions = () => useQuery({ queryKey: keys.suggestions, queryFn: optional(() => S.suggestions("ALL")), ...missingStays });

function useRuleChange(mutationFn) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.rules });
      qc.invalidateQueries({ queryKey: keys.suggestions });
      qc.invalidateQueries({ queryKey: ["rule-versions"] });
      qc.invalidateQueries({ queryKey: keys.metrics });
    },
  });
}

export const useCreateRuleVersion = () => useRuleChange(({ ruleId, change }) => S.createRuleVersion(ruleId, change));
export const useDecideSuggestion = () => useRuleChange(({ id, decision, note }) => S.decideSuggestion(id, decision, note));
export const usePreviewRule = () => useMutation({ mutationFn: ({ ruleId, params }) => S.previewRule(ruleId, params) });
export const useDraftRule = () => useMutation({ mutationFn: (text) => S.draftRule(text) });

// -------------------------------------------------------- advice for the day

/** Made in the background, so ask again each minute until it is there. */
export const useDayAdvice = () =>
  useQuery({
    queryKey: keys.dayAdvice,
    queryFn: optional(S.dayAdvice),
    staleTime: (query) => (query.state.data === null || query.state.data?.for_day ? Infinity : 0),
    refetchInterval: (query) => (query.state.data && !query.state.data.for_day ? 60_000 : false),
  });

// ------------------------------------------------------------- scoreboard

export const useMetrics = () => useQuery({ queryKey: keys.metrics, queryFn: optional(S.metrics), ...missingStays });
export const useBrief = () => useQuery({ queryKey: keys.brief, queryFn: optional(() => S.brief()), ...missingStays });
