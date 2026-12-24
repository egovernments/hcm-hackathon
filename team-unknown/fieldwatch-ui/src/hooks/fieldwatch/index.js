// Data hooks over FieldWatchService. Query keys are shared so a change from
// one screen (or a live event) refreshes every view that shows it.

import { useEffect, useMemo, useRef, useState } from "react";
import { hashKey, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FieldWatchService as S } from "../../services/fieldwatch/FieldWatchService.js";
import { openStream } from "../../services/fieldwatch/stream.js";
import { CHANGED_CODES, isCode, isStatus, notBuilt } from "../../services/errors.js";
import { USE_MOCK, apiBase } from "../../services/http.js";
import { areaShort, isoDay } from "../../utils/format.js";
import { FINAL_STATUSES, PAGE_SIZE } from "../../utils/constants.js";
import { isOver } from "../../utils/analysis.js";
import { rulesOn } from "../../utils/campaigns.js";
import { groupWithRights, isReported, withRights } from "../../utils/rights.js";

export const keys = {
  me: ["me"],
  health: ["health"],
  demoUsers: ["demo-users"],
  flags: (filters) => ["flags", filters],
  flagCount: (status) => ["flags", "count", status], // under "flags", so a flag change refreshes it
  groups: (area) => ["flags", "groups", area], // under "flags" too
  group: (id) => ["flags", "group", id],
  flag: (id) => ["flag", String(id)],
  activity: (id) => ["activity", String(id)],
  summary: ["summary"],
  areas: ["areas"],
  replay: ["replay"],
  rules: ["rules"],
  ruleVersions: (id) => ["rule-versions", id],
  drafts: ["rule-drafts"],
  signals: ["signals"],
  metrics: ["metrics"],
  campaignId: ["campaign-id"],
  campaigns: ["campaigns"],
  analyses: ["analyses"],
  analysis: (id) => ["analysis", id],
  brief: ["brief"],
  dayAdvice: ["day-advice"],
  questions: ["questions"],
};

/**
 * React Query hands a queryFn its own context, so a call that takes arguments is wrapped: () => S.metrics().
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
  refresh(qc, keys.drafts);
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
        if (isStatus(e, 401) || isCode(e, "InvalidAccessTokenException")) return null;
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

/** A login shows another user or campaign, so nothing read before it stays. */
function useNewLogin(mutationFn) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (me) => {
      qc.clear();
      qc.setQueryData(keys.me, me);
    },
  });
}
export const useLogin = () => useNewLogin((who) => S.login(who));

/** Open another campaign of the campaign manager: { userId, campaignNumber, password? }. See S.openCampaign. */
export const useOpenCampaign = () => useNewLogin((to) => S.openCampaign(to));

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

/** These flags with everything the engine knows. Give `rowVersion` too when it is known, so a changed flag is read again. */
export const useFlagsInFull = (flags) => useQuery({
  queryKey: ["flags-in-full", flags.map((f) => [f.id, f.rowVersion])],
  queryFn: () => S.flagsInFull(flags.map((f) => f.id)),
  enabled: flags.length > 0,
  staleTime: 60_000,
});

/**
 * One page of the list. `filters` are Flag search criteria (see FieldWatchService.flags).
 * While another page loads the old one stays; the rows of another filter never do.
 * With `matches` (the search box) every flag of the filters is read once and searched here.
 */
export function useFlagList(filters, offset = 0, matches = null) {
  const paged = useQuery({
    queryKey: [...keys.flags(filters), offset],
    queryFn: () => S.flags(filters, offset),
    enabled: !matches,
    placeholderData: (old, oldQuery) => (hashKey(oldQuery?.queryKey.slice(0, -1) ?? []) === hashKey(keys.flags(filters)) ? old : undefined),
  });
  const all = useQuery({ queryKey: [...keys.flags(filters), "all"], queryFn: () => S.allFlags(filters), enabled: !!matches });
  const found = useMemo(() => {
    if (!matches || !all.data) return undefined;
    const hits = all.data.Flags.filter(matches);
    return { ...all.data, Flags: hits.slice(offset, offset + PAGE_SIZE), TotalCount: hits.length, offset };
  }, [all.data, matches, offset]);
  const list = matches ? { ...all, data: found } : paged;
  // The engine's list has no numbers, no closing deadline and no penalty. A search by id has them, so ask once for the page.
  const bare = (list.data?.Flags || []).filter((f) => f.measured == null);
  const full = useFlagsInFull(bare);
  const data = useMemo(() => {
    if (!list.data || !full.data || !bare.length) return list.data;
    const byId = new Map(full.data.map((f) => [f.id, f]));
    return {
      ...list.data,
      Flags: list.data.Flags.map((f) => {
        const { measured, threshold, closeDueAt, penalty } = byId.get(f.id) || {};
        return measured == null ? f : { ...f, measured, threshold, closeDueAt, penalty };
      }),
    };
  }, [list.data, full.data]);
  return { ...list, data };
}

export function useFlag(id) {
  const qc = useQueryClient();
  return useQuery({ queryKey: keys.flag(id), queryFn: () => S.flag(id), enabled: id != null, select: (flag) => withRights(flag, qc.getQueryData(keys.me)) });
}
export const useActivity = (id) => useQuery({ queryKey: keys.activity(id), queryFn: () => S.activity(id), enabled: id != null });
/** Flags with this status, closed ones too: the engine's summary counts only open flags. */
export const useFlagCount = (status) => useQuery({ queryKey: keys.flagCount(status), queryFn: () => S.countFlags({ status: [status] }) });
/** A single flag that was reported cannot be reviewed from the groups either. */
const lockReported = (page) => page && { ...page, Cases: page.Cases.map((c) => (c.escalated && c.flagId ? { ...c, canAct: false } : c)) };
/** Open flags in groups. null when the engine has no grouping. */
export const useGroups = (area, enabled) =>
  useQuery({ queryKey: keys.groups(area), queryFn: optional(() => S.groups(area)), enabled, select: lockReported, ...missingStays });
/** Every reported flag in the user's areas: all that district supervisors and campaign managers see. */
export const useReported = (enabled) =>
  useQuery({ queryKey: keys.flags("reported"), queryFn: async () => (await S.allFlags({ escalated: true })).Flags.filter(isReported), enabled });
export function useGroup(id) {
  return useQuery({
    queryKey: keys.group(id),
    queryFn: async () => {
      const group = await S.group(id);
      if (!group?.escalated || !group.flags) return group;
      // The group does not say which of its flags were reported, so read their levels.
      const ids = group.flags.filter((f) => !FINAL_STATUSES.includes(f.status)).map((f) => f.id);
      const known = [];
      for (let i = 0; i < ids.length; i += 50) known.push(...(await S.flagsInFull(ids.slice(i, i + 50))));
      return groupWithRights(group, known);
    },
  });
}

/** One decision for a group: mutate({ group, flags, takeOut, sampleChecked, context, workflow }). */
export function useGroupDecision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: S.decideGroup,
    onSettled: () => {
      invalidateFlagViews(qc);
      qc.invalidateQueries({ queryKey: ["flag"] });
    },
  });
}
export const useSummary = () => useQuery({ queryKey: keys.summary, queryFn: () => S.summary() });

/** What to call the user's own areas and those with open flags: { path: name }, or the last part of the path when it has no name. */
export function useAreaNames() {
  const me = useQueryClient().getQueryData(keys.me);
  const areas = useSummary().data?.areas;
  return useMemo(() => Object.fromEntries([...(me?.areas || []), ...(areas || [])]
    .map((a) => [a.areaPath, a.name || areaShort(a.areaPath)])), [me, areas]);
}
/** The name of an area, or the last part of its path when no name is known. */
export function useAreaName() {
  const names = useAreaNames();
  return (path) => names[path] || areaShort(path);
}
export const useAreas = () => useQuery({ queryKey: keys.areas, queryFn: optional(S.areas), staleTime: Infinity });

/** The flag changed under the user (or moved past them): reload it. */
const reloadOnChange = (qc, id) => (e) => {
  if (isCode(e, ...CHANGED_CODES)) qc.invalidateQueries({ queryKey: keys.flag(id) });
};

/** Move a flag: mutate({ flag, workflow: { action, reasonCode, comments }, context }). */
export function useTransition(id) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ flag, workflow, context }) => S.transition(flag, workflow, context),
    onSuccess: (flag) => {
      qc.setQueryData(keys.flag(id), flag);
      invalidateFlagViews(qc);
    },
    onError: reloadOnChange(qc, id),
  });
}

/** Give the field supervisor a penalty for a reported flag: mutate({ flag, comments }). */
export function usePenalize(id) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ flag, comments }) => S.penalize(flag, comments),
    onSuccess: (penalty) => {
      qc.setQueryData(keys.flag(id), (flag) => flag && { ...flag, penalty });
      qc.invalidateQueries({ queryKey: keys.flag(id) }); // for the new line in its history
      // A penalty leaves the flag's rowVersion as it is, so the rows of the list would keep their old copy.
      qc.invalidateQueries({ queryKey: ["flags"] });
      qc.invalidateQueries({ queryKey: ["flags-in-full"] });
    },
    onError: (e) => { if (isCode(e, "DUPLICATE_PENALTY")) qc.invalidateQueries({ queryKey: keys.flag(id) }); },
  });
}

/** Save notes without moving the flag: mutate({ flag, context }). */
export function useUpdateContext(id) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ flag, context }) => S.updateContext(flag, context),
    onSuccess: (flag) => {
      qc.setQueryData(keys.flag(id), flag);
      invalidateFlagViews(qc);
    },
    onError: reloadOnChange(qc, id),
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

/** Campaign "now" in epoch ms, from the replay clock (full mock only). */
export const useCampaignNow = () => useReplay().data?.now || null;

/** Campaign time (ms), also where there is no replay to ask: then the time on the engine's metrics, read again each minute. */
export function useCampaignTime(enabled) {
  const now = useCampaignNow();
  const metrics = useQuery({ queryKey: keys.metrics, queryFn: optional(() => S.metrics()), ...missingStays, enabled: enabled && !now, refetchInterval: 60_000 });
  return now || metrics.data?.asOf || null;
}

/**
 * Today in the campaign (YYYY-MM-DD), whose clock may differ from the real one: by the replay, or else by the
 * time on the engine's metrics. The real date when neither says; "" until it is known, or while not `enabled`.
 */
export function useCampaignToday(tz, enabled = true) {
  const now = useCampaignNow();
  const metrics = useQuery({ queryKey: keys.metrics, queryFn: optional(() => S.metrics()), ...missingStays, enabled: enabled && !now });
  if (!enabled) return "";
  const at = now || metrics.data?.asOf || (metrics.isPending ? null : Date.now());
  return at ? isoDay(at, tz) : "";
}

/**
 * Whether the user may change rules now: { canEdit, locked, note, isPending }. Only a campaign manager may, and not on
 * the days of the campaign (`locked`). Pending until the campaign's day is known.
 */
export function useRuleRights(me, tz) {
  const manager = !!me.permissions?.editRules;
  const dated = manager && !!(me.campaign?.startDate || me.campaign?.endDate);
  const today = useCampaignToday(me.campaign?.tz || tz, dated);
  if (dated && !today) return { canEdit: false, locked: false, note: null, isPending: true };
  const { locked, note } = manager ? rulesOn(me.campaign, today, tz) : { locked: false, note: null };
  return { canEdit: manager && !locked, locked, note, isPending: false };
}

/**
 * Listen to the flag stream (POST /fieldwatch/flag/v1/_stream) while signed in. Flag events refresh the views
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

/** The version of each rule that runs now, or that is switched off. */
export const useRules = () => useQuery({ queryKey: keys.rules, queryFn: optional(S.rules), ...missingStays });
/** Every version of one rule, newest first. */
export const useRuleVersions = (ruleId, enabled = true) =>
  useQuery({ queryKey: keys.ruleVersions(ruleId), queryFn: optional(() => S.ruleVersions(ruleId)), enabled: !!ruleId && enabled, ...missingStays });
/** Draft versions waiting for a campaign manager: the suggestions. */
export const useRuleDrafts = () => useQuery({ queryKey: keys.drafts, queryFn: optional(S.ruleDrafts), ...missingStays });
/** What a rule can measure, with units and allowed ranges. */
export const useSignals = () => useQuery({ queryKey: keys.signals, queryFn: optional(S.signals), staleTime: Infinity });

function useRuleChange(mutationFn) {
  const qc = useQueryClient();
  const reload = () => {
    qc.invalidateQueries({ queryKey: keys.rules });
    qc.invalidateQueries({ queryKey: keys.drafts });
    qc.invalidateQueries({ queryKey: ["rule-versions"] });
  };
  return useMutation({
    mutationFn,
    onSuccess: () => {
      reload();
      qc.invalidateQueries({ queryKey: keys.metrics });
    },
    // Someone else changed the rule first: show what runs now.
    onError: (e) => isCode(e, "MISMATCHED_ROW_VERSION", "MOVE_NOT_ALLOWED") && reload(),
  });
}

/** Save a rule as a new DRAFT version. */
export const useCreateRule = () => useRuleChange((rule) => S.createRule(rule));
/** ACTIVATE, PAUSE or REJECT one version: mutate({ rule: { id, version }, action, comments }). */
export const useDecideRule = () => useRuleChange(({ rule, action, comments }) => S.decideRule(rule, action, comments));
export const usePreviewRule = () => useMutation({ mutationFn: (rule) => S.previewRule(rule) });
export const useDraftRule = () => useMutation({ mutationFn: (text) => S.draftRule(text) });

// -------------------------------------------------------- advice for the day

/** Made in the background, so ask again each minute until it is there. */
export const useDayAdvice = () =>
  useQuery({
    queryKey: keys.dayAdvice,
    queryFn: optional(S.dayAdvice),
    staleTime: (query) => (query.state.data === null || query.state.data?.forDay ? Infinity : 0),
    refetchInterval: (query) => (query.state.data && !query.state.data.forDay ? 60_000 : false),
  });

// --------------------------------------------------------- Ask FieldWatch

/** The ready-made questions, and whether users may type their own. The panel reads them again when it opens. */
export const useQuestions = (signedIn) => useQuery({ queryKey: keys.questions, queryFn: optional(S.questions), staleTime: Infinity, enabled: signedIn });
export const useAnswer = () => useMutation({ mutationFn: (question) => S.answer(question) });

// ------------------------------------------------------------- scoreboard

/**
 * The ID of the campaign the user is logged in to. The engine names it in Supervisor.campaign; one that does not yet
 * says it beside the learned rules, to campaign managers. null when it says neither.
 */
export function useCampaignId(campaign) {
  const { data } = useQuery({
    queryKey: keys.campaignId,
    queryFn: async () => (await optional(S.learning)())?.campaignNumber ?? null,
    enabled: !campaign?.id,
    staleTime: Infinity,
  });
  return campaign?.id ?? data ?? null;
}

/** The campaign manager's campaigns, the one of the login among them. */
export const useCampaigns = () => useQuery({ queryKey: keys.campaigns, queryFn: optional(S.campaigns), staleTime: Infinity });

const POLL_MS = 3000;

/** No analysis is running and none may start: the engine still reads the campaign, for about a minute after it starts. */
const isLoadingCampaign = (current) => current?.mode === "ON_DEMAND" && !current.mayStart && current.runningId == null;

/**
 * The Analyse button of the campaign review. `mode`: "loading", "missing" (the engine has no such call, or does not
 * name the campaign), "failed" (it did not answer), "auto" (it checks new records by itself) or "button".
 * `run` is the analysis started here, or by another manager while this page is open; `finished` is true once one
 * brought results since the page opened.
 */
export function useAnalysis({ tenantId, campaign }) {
  const qc = useQueryClient();
  const campaignNumber = campaign?.id ?? null;
  const [id, setId] = useState(null);
  const [finished, setFinished] = useState(false);
  const state = useQuery({
    queryKey: keys.analyses, queryFn: optional(() => S.analyses(campaignNumber)), enabled: campaignNumber != null, ...missingStays,
    refetchInterval: (query) => (isLoadingCampaign(query.state.data?.Current) ? 10_000 : false),
  });
  const current = state.data?.Current;
  const runningId = current?.runningId ?? null;
  useEffect(() => {
    if (runningId != null) setId(runningId);
  }, [runningId]);

  const one = useQuery({
    queryKey: keys.analysis(id),
    queryFn: async () => (await S.analyses(campaignNumber, id)).Analyses[0] ?? null, // null: the engine no longer knows it
    enabled: id != null,
    refetchInterval: (query) => (query.state.data === null || isOver(query.state.data) ? false : POLL_MS),
  });
  const run = one.data ?? null;
  const over = isOver(run);
  useEffect(() => {
    if (!over) return;
    if (run.status !== "FAILED") setFinished(true);
    qc.invalidateQueries({ queryKey: keys.analyses });
    qc.invalidateQueries({ queryKey: keys.health }); // no longer "not_analysed"
    invalidateFlagViews(qc);
  }, [run?.id, over]);

  const start = useMutation({
    mutationFn: () => S.analyse(tenantId, campaignNumber),
    onSuccess: (analysis) => {
      qc.setQueryData(keys.analysis(analysis.id), analysis);
      setId(analysis.id);
    },
    onError: (e) => {
      const other = isCode(e, "ANALYSIS_RUNNING") ? Number(e.fields[0]) : NaN;
      if (Number.isInteger(other)) setId(other); // another manager was faster: follow that one
      if (isCode(e, "ANALYSIS_RUNNING", "ANALYSIS_AUTOMATIC", "NOT_AUTHORIZED")) qc.invalidateQueries({ queryKey: keys.analyses });
    },
  });

  const mode = campaignNumber == null || isMissing(state) ? "missing" : current ? (current.mode === "ON_DEMAND" ? "button" : "auto") : state.error ? "failed" : "loading";
  const busy = start.isPending || (id != null && one.data !== null && !over);
  return {
    mode, run, busy, finished,
    waiting: !busy && isLoadingCampaign(current),
    analysedUntil: current?.analysedUntil ?? null,
    mayStart: mode === "button" && !busy && current.mayStart !== false,
    error: isCode(start.error, "ANALYSIS_RUNNING") ? null : start.error || (mode === "failed" ? state.error : null),
    start: () => start.mutate(),
    retry: () => state.refetch(),
  };
}
export const useMetrics = () => useQuery({ queryKey: keys.metrics, queryFn: optional(() => S.metrics()), ...missingStays });
export const useBrief = () => useQuery({ queryKey: keys.brief, queryFn: optional(() => S.brief()), ...missingStays });
