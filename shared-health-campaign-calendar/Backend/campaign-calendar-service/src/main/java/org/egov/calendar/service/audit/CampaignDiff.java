package org.egov.calendar.service.audit;

import org.egov.calendar.domain.StoredCampaign;

import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;

/**
 * What changed in a campaign between two saves, for the audit log. Only the fields that changed are kept, as
 * {"field": {"from": old, "to": new}}. Lists whose order means nothing (tags, boundary codes, area
 * keys) are compared as sets; codes and areas are kept as {"added": [...], "removed": [...]}, because a campaign can
 * list thousands of them. The owner email itself is never kept: only {"ownerEmail": {"set" | "changed" | "removed": true}}.
 */
public final class CampaignDiff {

    /** At most this many codes (or areas) are kept per list; the counts say how many there were. */
    static final int MAX_LISTED = 100;

    private CampaignDiff() {
    }

    /** The parts of a campaign the audit log compares. */
    public record Snapshot(String name, String projectType, String campaignType, long startDate, long endDate,
                           String status, String ownerStage, String seriesId, String organisationName,
                           Set<String> tags, String planUrl, String hierarchyType, String countryKey,
                           Set<String> boundaryCodes, Set<String> areaKeys, String ownerEmail,
                           List<org.egov.calendar.domain.Activity> activities) {

        public static Snapshot of(StoredCampaign c, Collection<String> boundaryCodes, Collection<String> areaKeys) {
            return new Snapshot(c.getName(), c.getProjectType(), c.getCampaignType(), c.getStartDate(),
                    c.getEndDate(), c.getStatus(), c.getOwnerStage(), c.getSeriesId(), c.getOrganisationName(),
                    set(c.getTags()), c.getPlanUrl(), c.getHierarchyType(), c.getCountryKey(), set(boundaryCodes),
                    set(areaKeys), c.getOwnerEmail(), c.getActivities() == null ? List.of() : c.getActivities());
        }
    }

    /**
     * The changed fields, in a fixed order. {@code before} null means the campaign is new: every field that has a
     * value is listed (from null). Empty when nothing changed.
     */
    public static Map<String, Object> changes(Snapshot before, Snapshot after) {
        Map<String, Object> out = new LinkedHashMap<>();
        boolean created = before == null;
        value(out, "name", created ? null : before.name(), after.name());
        value(out, "projectType", created ? null : before.projectType(), after.projectType());
        value(out, "campaignType", created ? null : before.campaignType(), after.campaignType());
        value(out, "startDate", created ? null : before.startDate(), after.startDate());
        value(out, "endDate", created ? null : before.endDate(), after.endDate());
        value(out, "status", created ? null : before.status(), after.status());
        value(out, "ownerStage", created ? null : before.ownerStage(), after.ownerStage());
        value(out, "seriesId", created ? null : before.seriesId(), after.seriesId());
        value(out, "organisationName", created ? null : before.organisationName(), after.organisationName());
        value(out, "tags", created ? null : list(before.tags()), list(after.tags()));
        value(out, "planUrl", created ? null : before.planUrl(), after.planUrl());
        value(out, "hierarchyType", created ? null : before.hierarchyType(), after.hierarchyType());
        value(out, "countryKey", created ? null : before.countryKey(), after.countryKey());
        members(out, "boundaryCodes", created ? Set.of() : before.boundaryCodes(), after.boundaryCodes());
        members(out, "areas", created ? Set.of() : before.areaKeys(), after.areaKeys());
        value(out, "activities", created ? null : before.activities(), after.activities());
        ownerEmail(out, created ? null : before.ownerEmail(), after.ownerEmail());
        return out;
    }

    /** CREATED for a new campaign; STATUS_CHANGED when its status is among the changes; otherwise UPDATED. */
    public static String action(boolean created, Map<String, Object> changes) {
        if (created) {
            return AuditLog.CREATED;
        }
        return changes.containsKey("status") ? AuditLog.STATUS_CHANGED : AuditLog.UPDATED;
    }

    /** {"from": old, "to": new}; a missing side is written as null. */
    public static Map<String, Object> fromTo(Object from, Object to) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("from", from);
        m.put("to", to);
        return m;
    }

    private static void value(Map<String, Object> out, String field, Object from, Object to) {
        Object a = empty(from) ? null : from;
        Object b = empty(to) ? null : to;
        if (!Objects.equals(a, b)) {
            out.put(field, fromTo(a, b));
        }
    }

    private static void members(Map<String, Object> out, String field, Set<String> before, Set<String> after) {
        Set<String> added = new TreeSet<>(after);
        added.removeAll(before);
        Set<String> removed = new TreeSet<>(before);
        removed.removeAll(after);
        if (added.isEmpty() && removed.isEmpty()) {
            return;
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("added", added.stream().limit(MAX_LISTED).toList());
        m.put("removed", removed.stream().limit(MAX_LISTED).toList());
        if (added.size() > MAX_LISTED || removed.size() > MAX_LISTED) {
            m.put("addedCount", added.size());
            m.put("removedCount", removed.size());
        }
        out.put(field, m);
    }

    /** Never the address: only whether one was set, changed or removed. */
    private static void ownerEmail(Map<String, Object> out, String before, String after) {
        String a = empty(before) ? null : before.trim();
        String b = empty(after) ? null : after.trim();
        if (Objects.equals(a, b)) {
            return;
        }
        String what = a == null ? "set" : b == null ? "removed" : "changed";
        out.put("ownerEmail", Map.of(what, true));
    }

    private static boolean empty(Object v) {
        return v == null || (v instanceof String s && s.isBlank()) || (v instanceof Collection<?> c && c.isEmpty());
    }

    private static Set<String> set(Collection<String> values) {
        Set<String> s = new TreeSet<>();
        if (values != null) {
            values.stream().filter(Objects::nonNull).forEach(s::add);
        }
        return s;
    }

    private static List<String> list(Set<String> values) {
        return values == null ? List.of() : List.copyOf(values);
    }
}
