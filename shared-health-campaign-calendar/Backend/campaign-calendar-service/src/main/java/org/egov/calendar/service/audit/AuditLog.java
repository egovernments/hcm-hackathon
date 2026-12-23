package org.egov.calendar.service.audit;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AuditRepository;
import org.egov.calendar.repository.AuditRepository.AuditRow;
import org.egov.calendar.repository.AuditRepository.Filter;
import org.egov.calendar.repository.AuditRepository.StoredAuditRow;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.ClashRepository;
import org.egov.calendar.repository.ClashRepository.ClashRecord;
import org.egov.calendar.repository.ClashRuleRepository;
import org.egov.calendar.service.CampaignLookup;
import org.egov.calendar.service.ResponseInfoFactory;
import org.egov.calendar.service.SettingsService;
import org.egov.calendar.service.match.PlaceResolver;
import org.egov.calendar.web.models.AuditEntry;
import org.egov.calendar.web.models.AuditSearchCriteria;
import org.egov.calendar.web.models.AuditSearchResponse;
import org.egov.calendar.web.models.CampaignHistoryItem;
import org.egov.calendar.web.models.CampaignHistoryResponse;
import org.egov.calendar.web.models.ClashHistoryEntry;
import org.egov.calendar.web.models.RequestInfo;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * The audit log: every change to a calendar record is written down in the same transaction as the change, and
 * can be read back per record. It holds no personal data: no email address, no person's name and no token
 * (a campaign's owner email shows only as set, changed or removed).
 */
@Service
@RequiredArgsConstructor
public class AuditLog {

    public static final String CAMPAIGN = "CAMPAIGN";
    public static final String SETTING = "SETTING";
    public static final String CAMPAIGN_TYPE = "CAMPAIGN_TYPE";
    public static final String AREA_LIST = "AREA_LIST";
    /** The administrator's decision on a place name from a campaign. */
    public static final String AREA_MATCH = "AREA_MATCH";
    public static final String SUBSCRIPTION = "SUBSCRIPTION";
    public static final String PARTNER_USER = "PARTNER_USER";

    static final Set<String> ENTITY_TYPES = Set.of(CAMPAIGN, SETTING, CAMPAIGN_TYPE, AREA_LIST, AREA_MATCH, SUBSCRIPTION,
            PARTNER_USER);

    public static final String CREATED = "CREATED";
    public static final String UPDATED = "UPDATED";
    public static final String STATUS_CHANGED = "STATUS_CHANGED";
    public static final String OWNER_EMAILS_STOPPED = "OWNER_EMAILS_STOPPED";
    public static final String ADDED = "ADDED";
    public static final String REMOVED = "REMOVED";
    public static final String UPLOADED = "UPLOADED";
    public static final String FETCHED = "FETCHED";
    public static final String CONFIRMED = "CONFIRMED";
    public static final String UNSUBSCRIBED = "UNSUBSCRIBED";
    public static final String SIGNED_UP = "SIGNED_UP";
    public static final String DELETED = "DELETED";

    static final int DEFAULT_LIMIT = 50;
    static final int MAX_LIMIT = 200;
    static final int DEFAULT_HISTORY_LIMIT = 200;
    static final int MAX_HISTORY_LIMIT = 500;
    private static final int MAX_ACTIONS = 20;

    static final String KIND_CAMPAIGN = "CAMPAIGN";
    static final String KIND_FLAG = "FLAG";

    private static final TypeReference<Map<String, Object>> MAP = new TypeReference<>() {
    };

    private final AuditRepository repository;
    private final CampaignRepository campaignRepository;
    private final ClashRepository clashRepository;
    private final CampaignLookup campaignLookup;
    private final ObjectMapper objectMapper;

    // ---------------------------------------------------------------- writing

    /**
     * Writes one change, in the caller's transaction.
     *
     * @param changes only what changed; must hold no personal data
     * @param scope   the country key, or null for "default"
     */
    public void record(String entityType, String entityId, String action, Map<String, Object> changes, Actor actor,
                       String sourceSystem, String scope) {
        repository.insert(List.of(new AuditRow(entityType, entityId, action, json(changes), actor.kind().name(),
                actor.userId(), sourceSystem, actor.requestMsgId(), ClashRuleRepository.scope(scope),
                System.currentTimeMillis())));
    }

    /** The parts of a saved campaign the audit log compares, with its boundary codes and listed areas. */
    public CampaignDiff.Snapshot snapshot(StoredCampaign c) {
        List<String> codes = campaignRepository.findBoundaries(c.getId()).stream().map(b -> b[0]).toList();
        List<String> areas = campaignRepository.findListedAreas(List.of(c.getId())).getOrDefault(c.getId(), List.of())
                .stream().map(PlaceResolver.Listed::key).toList();
        return CampaignDiff.Snapshot.of(c, codes, areas);
    }

    /**
     * A campaign was saved: writes what changed (CREATED, STATUS_CHANGED or UPDATED). A save that changes nothing
     * writes nothing.
     *
     * @param before null when the campaign is new
     */
    public void campaignSaved(UUID campaignId, CampaignDiff.Snapshot before, CampaignDiff.Snapshot after, Actor actor,
                              String sourceSystem, String scope) {
        campaignSaved(campaignId, before, after, actor, sourceSystem, scope, null);
    }

    /**
     * The same, with the reason the person gave for the change (from the edit screen); kept with the changes. A save
     * that changes nothing still writes nothing, whatever the reason.
     */
    public void campaignSaved(UUID campaignId, CampaignDiff.Snapshot before, CampaignDiff.Snapshot after, Actor actor,
                              String sourceSystem, String scope, String reason) {
        Map<String, Object> changes = CampaignDiff.changes(before, after);
        if (changes.isEmpty()) {
            return;
        }
        if (reason != null && !reason.isBlank()) {
            changes.put("reason", reason.trim());
        }
        record(CAMPAIGN, campaignId.toString(), CampaignDiff.action(before == null, changes), changes, actor,
                sourceSystem, scope);
    }

    // ---------------------------------------------------------------- reading

    public AuditSearchResponse search(RequestInfo requestInfo, AuditSearchCriteria criteria) {
        Filter filter = validate(criteria);
        int limit = criteria.getLimit() != null ? criteria.getLimit() : DEFAULT_LIMIT;
        int offset = criteria.getOffset() != null ? criteria.getOffset() : 0;
        List<AuditEntry> entries = repository.search(filter, limit, offset).stream().map(this::toApi).toList();
        return AuditSearchResponse.builder()
                .responseInfo(ResponseInfoFactory.create(requestInfo, true))
                .auditEntries(entries)
                .totalCount(repository.count(filter))
                .build();
    }

    /**
     * A campaign's changes and the steps of its saved flags, newest first. {@code id} is this service's id, or the
     * campaign's id in the system it came from (with sourceSystem when that is not HCM).
     */
    public CampaignHistoryResponse campaignHistory(String id, String sourceSystem, Integer limit) {
        if (!StringUtils.hasText(id) || id.trim().length() > 256) {
            throw new CustomException(ErrorCodes.INVALID_CAMPAIGN_ID, "The campaign id is required (at most 256 characters)");
        }
        if (limit != null && (limit < 1 || limit > MAX_HISTORY_LIMIT)) {
            throw new CustomException(ErrorCodes.INVALID_PAGINATION, "limit must be between 1 and " + MAX_HISTORY_LIMIT);
        }
        if (sourceSystem != null && sourceSystem.trim().length() > 32) {
            throw new CustomException(ErrorCodes.INVALID_FIELD_LENGTH, "sourceSystem is at most 32 characters");
        }
        int max = limit != null ? limit : DEFAULT_HISTORY_LIMIT;
        StoredCampaign campaign = campaignLookup.find(id.trim(), sourceSystem);
        if (campaign == null) {
            throw new CustomException(ErrorCodes.CAMPAIGN_NOT_FOUND, "No campaign with id " + id.trim(), HttpStatus.NOT_FOUND);
        }
        UUID campaignId = campaign.getId();

        Filter own = new Filter(CAMPAIGN, List.of(campaignId.toString()), null, null, null, null);
        List<CampaignHistoryItem> items = new ArrayList<>();
        List<ClashRecord> flags = clashRepository.findForCampaign(campaignId);
        Map<UUID, List<ClashHistoryEntry>> steps = clashRepository.findHistory(flags.stream().map(ClashRecord::id).toList());
        long flagSteps = 0;
        for (ClashRecord flag : flags) {
            List<ClashHistoryEntry> list = new ArrayList<>(steps.getOrDefault(flag.id(), List.of()));
            Collections.reverse(list);
            flagSteps += list.size();
            for (ClashHistoryEntry step : list) {
                items.add(flagItem(flag, campaignId, step));
            }
        }
        repository.search(own, max, 0).forEach(row -> items.add(campaignItem(row)));
        // newest first; at the same moment the flag step comes before the campaign change that caused it
        items.sort(Comparator.comparing(CampaignHistoryItem::getTime, Comparator.reverseOrder())
                .thenComparing(i -> KIND_FLAG.equals(i.getKind()) ? 0 : 1));
        long total = repository.count(own) + flagSteps;
        return CampaignHistoryResponse.builder()
                .responseInfo(ResponseInfoFactory.create(null, true))
                .campaignId(campaignId.toString())
                .externalId(campaign.getExternalId())
                .sourceSystem(campaign.getSourceSystem())
                .history(items.size() > max ? items.subList(0, max) : items)
                .totalCount(total)
                .build();
    }

    private CampaignHistoryItem campaignItem(StoredAuditRow row) {
        return CampaignHistoryItem.builder()
                .kind(KIND_CAMPAIGN)
                .time(row.time())
                .action(row.action())
                .changes(read(row.changesJson()))
                .actorKind(row.actorKind())
                .actorUserId(row.actorUserId() == null ? null : row.actorUserId().toString())
                .sourceSystem(row.sourceSystem())
                .requestMsgId(row.requestMsgId())
                .build();
    }

    /** acted_by is never returned: the flag history shows only "SYSTEM" for automatic steps. */
    private static CampaignHistoryItem flagItem(ClashRecord flag, UUID campaignId, ClashHistoryEntry step) {
        return CampaignHistoryItem.builder()
                .kind(KIND_FLAG)
                .time(step.getTime())
                .action(step.getAction())
                .actorKind("system".equals(step.getActedBy()) ? Actor.Kind.SYSTEM.name() : null)
                .clashId(flag.id().toString())
                .otherCampaignId(flag.otherSide(campaignId).toString())
                .clashType(flag.type())
                .actingCampaignId(step.getActingCampaignId())
                .fromStatus(step.getFromStatus())
                .toStatus(step.getToStatus())
                .note(step.getNote())
                .build();
    }

    private AuditEntry toApi(StoredAuditRow row) {
        return AuditEntry.builder()
                .id(row.id())
                .entityType(row.entityType())
                .entityId(row.entityId())
                .action(row.action())
                .changes(read(row.changesJson()))
                .actorKind(row.actorKind())
                .actorUserId(row.actorUserId() == null ? null : row.actorUserId().toString())
                .sourceSystem(row.sourceSystem())
                .requestMsgId(row.requestMsgId())
                .country(row.scope())
                .time(row.time())
                .build();
    }

    /** Checks the search, listing every problem at once, and turns it into a filter. */
    private Filter validate(AuditSearchCriteria c) {
        if (c == null) {
            throw new CustomException(ErrorCodes.MISSING_SEARCH_CRITERIA, "SearchCriteria is required");
        }
        Map<String, String> errors = new LinkedHashMap<>();
        String type = null;
        if (c.getEntityType() != null) {
            type = c.getEntityType().trim().toUpperCase(Locale.ROOT);
            if (!ENTITY_TYPES.contains(type)) {
                errors.put(ErrorCodes.INVALID_ENTITY_TYPE, "SearchCriteria.entityType must be one of CAMPAIGN, SETTING, "
                        + "CAMPAIGN_TYPE, AREA_LIST, AREA_MATCH, SUBSCRIPTION, PARTNER_USER");
            }
        }
        if (c.getEntityId() != null && (!StringUtils.hasText(c.getEntityId()) || c.getEntityId().trim().length() > 256)) {
            errors.put(ErrorCodes.INVALID_ENTITY_ID, "SearchCriteria.entityId must not be blank (at most 256 characters)");
        }
        if (c.getSourceSystem() != null && c.getSourceSystem().trim().length() > 32) {
            errors.put(ErrorCodes.INVALID_FIELD_LENGTH, "SearchCriteria.sourceSystem is at most 32 characters");
        }
        String scope = null;
        if (c.getCountry() != null) {
            scope = SettingsService.countryKey(c.getCountry());
            if (scope == null) {
                errors.put(ErrorCodes.INVALID_COUNTRY, "SearchCriteria.country must be a country name such as Nigeria, "
                        + "or \"default\" (at most 64 characters)");
            }
        }
        List<String> actions = null;
        if (c.getActions() != null) {
            if (c.getActions().size() > MAX_ACTIONS || c.getActions().stream()
                    .anyMatch(a -> !StringUtils.hasText(a) || a.trim().length() > 48)) {
                errors.put(ErrorCodes.INVALID_AUDIT_ACTION, "SearchCriteria.actions takes at most " + MAX_ACTIONS
                        + " actions such as CREATED, UPDATED or STATUS_CHANGED (each at most 48 characters)");
            } else {
                actions = c.getActions().stream().map(a -> a.trim().toUpperCase(Locale.ROOT)).distinct().toList();
            }
        }
        if (c.getLimit() != null && (c.getLimit() < 1 || c.getLimit() > MAX_LIMIT)) {
            errors.put(ErrorCodes.INVALID_PAGINATION, "SearchCriteria.limit must be between 1 and " + MAX_LIMIT);
        }
        if (c.getOffset() != null && c.getOffset() < 0) {
            errors.put(ErrorCodes.INVALID_PAGINATION, "SearchCriteria.offset must not be negative");
        }
        if (c.getFromDate() != null && c.getToDate() != null && c.getToDate() < c.getFromDate()) {
            errors.put(ErrorCodes.INVALID_DATES, "SearchCriteria.toDate must not be before fromDate");
        }
        if (!errors.isEmpty()) {
            throw new CustomException(errors);
        }
        List<String> ids = c.getEntityId() == null ? null : entityIds(type, c.getEntityId().trim(), c.getSourceSystem());
        return new Filter(type, ids, scope, actions, c.getFromDate(), c.getToDate());
    }

    /**
     * The ids a record may be stored under, from the id a person gave: a campaign's id in HCM (or another system)
     * becomes this service's id; a country name its key; a pair "POLIO|Vitamin_A" its order-free key.
     */
    private List<String> entityIds(String type, String given, String sourceSystem) {
        List<String> ids = new ArrayList<>();
        if (type == null || CAMPAIGN.equals(type)) {
            StoredCampaign c = campaignLookup.find(given, sourceSystem);
            if (c != null) {
                ids.add(c.getId().toString());
            }
        }
        if (SETTING.equals(type)) {
            String key = SettingsService.countryKey(given);
            ids.add(key != null ? key : given);
        } else if (CAMPAIGN_TYPE.equals(type)) {
            ids.add(org.egov.calendar.service.CampaignTypeService.key(given));
        } else if (AREA_LIST.equals(type)) {
            ids.add(given.toUpperCase(Locale.ROOT));
        } else if (!CAMPAIGN.equals(type) || ids.isEmpty()) {
            ids.add(isUuid(given) ? given.toLowerCase(Locale.ROOT) : given);
        }
        return ids.stream().distinct().toList();
    }

    private static boolean isUuid(String s) {
        try {
            return s.length() == 36 && UUID.fromString(s) != null;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private String json(Map<String, Object> changes) {
        if (changes == null || changes.isEmpty()) {
            return "{}";
        }
        try {
            return objectMapper.writeValueAsString(changes);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("An audit entry could not be written as JSON", e);
        }
    }

    private Map<String, Object> read(String json) {
        if (json == null || json.isBlank()) {
            return Map.of();
        }
        try {
            return readable(objectMapper.readValue(json, MAP));
        } catch (JsonProcessingException e) {
            return Map.of();
        }
    }

    /** JSONB does not keep key order: fields come back in name order, each with "from" before "to". */
    static Map<String, Object> readable(Map<String, Object> changes) {
        Map<String, Object> out = new java.util.TreeMap<>();
        changes.forEach((field, value) -> {
            if (value instanceof Map<?, ?> inner && (inner.containsKey("from") || inner.containsKey("to"))) {
                Map<Object, Object> fromTo = new LinkedHashMap<>();
                fromTo.put("from", inner.get("from"));
                fromTo.put("to", inner.get("to"));
                inner.forEach(fromTo::putIfAbsent);
                out.put(field, fromTo);
            } else {
                out.put(field, value);
            }
        });
        return out;
    }
}
