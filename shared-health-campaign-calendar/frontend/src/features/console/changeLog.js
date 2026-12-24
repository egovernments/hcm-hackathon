/**
 * The Change Log (design prototype ChangeLogPage): every change the partner made to their campaigns, newest first,
 * as plain sentences. Built from the calendar service's records only: each campaign's history
 * (GET /v1/campaign/{id}/history) and, for campaigns deleted since, the audit log (POST /v1/audit/_search).
 */
import { useQueries, useQuery } from "@tanstack/react-query";
import { masterData } from "../../config/masterData";
import { calendarApi } from "../../services/calendarApi";
import { fmt, toDay, todayDay } from "../calendar-view/dates";

const HISTORY_LIMIT = 100;
const DELETED_LIMIT = 200;

/** Changes the partner made; the service's own background steps (actorKind SYSTEM, ADMIN, HCM) are left out. */
const byPartner = (item) => !item.actorKind || item.actorKind === "PARTNER";

const typeName = (code) => masterData.CampaignTypes.find((x) => x.code === String(code || "").toUpperCase())?.name || code || "—";
const statusName = (code) => masterData.CampaignStatuses.find((x) => x.code === String(code || "").toUpperCase())?.name || code || "—";
const STAGE_KEY = { PLANNED: "SHCC_STATUS_PLANNED", CONFIRMED: "SHCC_STATUS_CONFIRMED", ONGOING: "SHCC_STATUS_ONGOING", COMPLETED: "SHCC_STATUS_COMPLETED" };

/** "22 Dec 2026, 14:30" in the reader's language and time zone. */
export const stampOf = (ms, locale) => {
  if (!Number.isFinite(ms)) return "";
  // The local date of this moment. Not toDay: that is for campaign dates, and reads some clock times as midnight elsewhere.
  const day = todayDay(new Date(ms));
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
  return `${fmt(day, locale)}, ${time}`;
};

/**
 * The sentences for one recorded change: one per field that changed, in the service's fixed order.
 * `t` translates, `locale` formats dates, `countryName` names a country key.
 */
export const describeChange = (item, { t, locale, countryName = (k) => k }) => {
  const action = item.action;
  if (action === "CREATED") return [t("SHCC_MY_LOG_CREATED")];
  if (action === "DELETED") return [t("SHCC_MY_LOG_DELETED")];
  if (action === "OWNER_EMAILS_STOPPED") return [t("SHCC_MY_LOG_EMAILS_STOPPED")];
  if (action !== "UPDATED" && action !== "STATUS_CHANGED") return [t("SHCC_MY_LOG_OTHER")];

  const ch = item.changes || {};
  const date = (ms) => (toDay(ms) === null ? "—" : fmt(toDay(ms), locale));
  const fromTo = (field, key, show = (v) => v ?? "—") =>
    ch[field] && typeof ch[field] === "object" && "to" in ch[field] ? t(key, { from: show(ch[field].from), to: show(ch[field].to) }) : null;
  const out = [
    fromTo("name", "SHCC_MY_LOG_NAME"),
    // The type code is what people chose; projectType is the same choice as text, so it only counts alone.
    fromTo("campaignType", "SHCC_MY_LOG_TYPE", typeName) || fromTo("projectType", "SHCC_MY_LOG_TYPE", typeName),
    fromTo("startDate", "SHCC_MY_LOG_START", date),
    fromTo("endDate", "SHCC_MY_LOG_END", date),
    fromTo("status", "SHCC_MY_LOG_STATUS", statusName),
    fromTo("ownerStage", "SHCC_MY_LOG_STAGE", (v) => (STAGE_KEY[v] ? t(STAGE_KEY[v]) : v ?? "—")),
    fromTo("organisationName", "SHCC_MY_LOG_ORG"),
    fromTo("countryKey", "SHCC_MY_LOG_COUNTRY", (v) => (v ? countryName(v) : "—")),
    ch.areas
      ? t("SHCC_MY_LOG_AREAS", {
          added: ch.areas.addedCount ?? (ch.areas.added || []).length,
          removed: ch.areas.removedCount ?? (ch.areas.removed || []).length,
        })
      : null,
    ch.activities ? t("SHCC_MY_LOG_EVENTS") : null,
    ch.planUrl ? t("SHCC_MY_LOG_PLAN") : null,
    ch.tags ? t("SHCC_MY_LOG_TAGS") : null,
  ].filter(Boolean);
  return out.length ? out : [t("SHCC_MY_LOG_OTHER")];
};

/**
 * The table's rows, newest first: { key, time, campaignId, campaign, what, reason }.
 * histories: [{ campaign: { id, name }, items: [history item] }]. deleted: audit entries of deleted campaigns.
 */
export const logRows = (histories, deleted, opts) => {
  const rows = [];
  const add = (campaignId, campaign, item, i) => {
    if (item.kind && item.kind !== "CAMPAIGN") return;
    if (!byPartner(item)) return;
    const reason = String(item.changes?.reason || "").trim();
    describeChange(item, opts).forEach((what, j) =>
      rows.push({ key: `${campaignId}-${item.time}-${i}-${j}`, time: item.time || 0, campaignId, campaign, what, reason }),
    );
  };
  histories.forEach(({ campaign, items }) => (items || []).forEach((item, i) => add(campaign.id, campaign.name, item, i)));
  const known = new Set(histories.map((h) => h.campaign.id));
  deleted
    .filter((e) => !known.has(e.entityId))
    .forEach((e, i) => add(e.entityId, e.changes?.name?.from || "—", { ...e, kind: "CAMPAIGN" }, `d${i}`));
  // Newest first; the sentences of one save keep their order.
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => b.r.time - a.r.time || a.i - b.i)
    .map(({ r }) => r);
};

/**
 * The Change Log's data. `mine`: the partner's campaigns on the calendar; `meId`: the partner, so only their own
 * deletions are listed; `campaignId`: one campaign only (it may have been deleted).
 */
export const useChangeLog = (mine, meId, campaignId) => {
  const picked = campaignId ? mine.filter((c) => c.id === campaignId) : mine;
  const histories = useQueries({
    queries: picked.map((c) => ({
      queryKey: ["campaign-history", c.id, "log"],
      queryFn: () => calendarApi.getCampaignHistory(c.id, HISTORY_LIMIT),
    })),
  });
  const deleted = useQuery({
    queryKey: ["my-deleted", meId],
    queryFn: () =>
      calendarApi
        .searchAudit({ entityType: "CAMPAIGN", actions: ["DELETED"], limit: DELETED_LIMIT })
        .then((res) => (res?.AuditEntries || []).filter((e) => e.actorUserId && e.actorUserId === meId)),
    enabled: Boolean(meId),
  });
  return {
    histories: picked.map((c, i) => ({ campaign: c, items: histories[i]?.data?.History || [] })),
    deleted: (deleted.data || []).filter((e) => !campaignId || e.entityId === campaignId),
    isLoading: histories.some((h) => h.isLoading) || (Boolean(meId) && deleted.isLoading),
    isError: histories.some((h) => h.isError) || deleted.isError,
  };
};
