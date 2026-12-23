package org.egov.calendar.service;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.CampaignTypeRepository;
import org.egov.calendar.repository.CampaignTypeRepository.CampaignTypeRow;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Campaign types (sheet rule 4): each campaign has one type from a fixed list; same type scores 30, different 0.
 * A project type is matched to the list by its code or any alias, ignoring case and punctuation ("MR-DN" = "mr dn").
 */
@Service
@RequiredArgsConstructor
public class CampaignTypeService {

    private final CampaignTypeRepository repository;
    private final org.egov.calendar.service.audit.AuditLog auditLog;

    /** A campaign's type: its code, how it is shown, and whether it is on the list. */
    public record Resolved(String code, String name, boolean listed) {
    }

    /** "Measles-Rubella" becomes MEASLES_RUBELLA: upper case, every run of other characters as one "_". */
    public static String key(String given) {
        if (given == null) {
            return "";
        }
        String k = given.trim().toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]+", "_");
        return k.replaceAll("^_+|_+$", "");
    }

    /** The type of a project type, or null when it is not on the list. */
    public Resolved find(String projectType) {
        String k = key(projectType);
        if (k.isEmpty()) {
            return null;
        }
        return repository.findByKey(k).map(t -> new Resolved(t.code(), t.name(), true)).orElse(null);
    }

    /**
     * The type of a campaign. HCM campaigns whose project type is not on the list keep it as their own type (they
     * are compared only with campaigns of the same project type); everyone else must pick from the list.
     */
    public Resolved resolve(String projectType, boolean fromHcm) {
        Resolved r = find(projectType);
        if (r != null) {
            return r;
        }
        if (fromHcm && !key(projectType).isEmpty()) {
            return new Resolved(key(projectType), projectType.trim(), false);
        }
        throw new CustomException(ErrorCodes.INVALID_CAMPAIGN_TYPE, "CampaignDetails.projectType '" + projectType
                + "' is not a campaign type. Pick one from GET /v1/campaign-types: " + String.join(", ", codes()));
    }

    public List<CampaignTypeRow> all() {
        return repository.all();
    }

    private volatile Map<String, CampaignTypeRow> types = Map.of();
    private volatile long namesAt;

    /** The listed types by code, cached a minute. */
    private Map<String, CampaignTypeRow> types() {
        if (System.currentTimeMillis() - namesAt > 60_000) {
            Map<String, CampaignTypeRow> m = new java.util.HashMap<>();
            repository.all().forEach(t -> m.put(t.code(), t));
            types = m;
            namesAt = System.currentTimeMillis();
        }
        return types;
    }

    /** How a type code is shown (the list's name), or the code itself when it is not on the list. Cached a minute. */
    public String nameOf(String code) {
        if (code == null) {
            return null;
        }
        CampaignTypeRow t = types().get(code);
        return t == null ? code : t.name();
    }

    /** The disease group of a type code; null when the type is not on the list (an HCM type nobody added yet). */
    public String diseaseOf(String code) {
        if (code == null) {
            return null;
        }
        CampaignTypeRow t = types().get(code);
        return t == null ? null : t.disease();
    }

    private List<String> codes() {
        return repository.all().stream().map(CampaignTypeRow::code).toList();
    }

    /** Adds a type or changes its name and aliases (administrator); keeps its disease group. */
    @Transactional
    public CampaignTypeRow upsert(String code, String name, List<String> aliases) {
        return upsert(code, name, aliases, null);
    }

    /**
     * Adds a type or changes its name, aliases and, when given, its disease group (a code of
     * {@link org.egov.calendar.domain.DiseaseGroup}; a new type without one is in OTHER). Administrator only.
     */
    @Transactional
    public CampaignTypeRow upsert(String code, String name, List<String> aliases, String disease) {
        Map<String, String> errors = new LinkedHashMap<>();
        java.util.Optional<org.egov.calendar.domain.DiseaseGroup> group = org.egov.calendar.domain.DiseaseGroup.of(disease);
        if (disease != null && group.isEmpty()) {
            errors.put(ErrorCodes.INVALID_DISEASE, "disease must be one of " + org.egov.calendar.domain.DiseaseGroup.codes());
        }
        String k = key(code);
        if (k.isEmpty() || k.length() > 64) {
            errors.put(ErrorCodes.INVALID_CAMPAIGN_TYPE, "code is required (letters and digits, at most 64)");
        }
        if (!StringUtils.hasText(name) || name.trim().length() > 256) {
            errors.put(ErrorCodes.INVALID_FIELD_LENGTH, "name is required (at most 256 characters)");
        }
        Set<String> keys = new LinkedHashSet<>();
        keys.add(k);
        if (aliases != null) {
            if (aliases.size() > 50) {
                errors.put(ErrorCodes.INVALID_CAMPAIGN_TYPE, "at most 50 aliases");
            }
            aliases.stream().map(CampaignTypeService::key).filter(a -> !a.isEmpty() && a.length() <= 128).forEach(keys::add);
        }
        if (!errors.isEmpty()) {
            throw new CustomException(errors);
        }
        List<String> taken = repository.aliasesTakenByOthers(k, List.copyOf(keys));
        if (!taken.isEmpty()) {
            throw new CustomException(ErrorCodes.INVALID_CAMPAIGN_TYPE, "These names already belong to another type: "
                    + String.join(", ", taken));
        }
        CampaignTypeRow before = repository.all().stream().filter(t -> t.code().equals(k)).findFirst().orElse(null);
        repository.upsert(k, name.trim(), List.copyOf(keys), group.map(Enum::name).orElse(null), System.currentTimeMillis());
        namesAt = 0;
        CampaignTypeRow after = repository.findByKey(k).orElseThrow();
        Map<String, Object> changes = new LinkedHashMap<>();
        if (before == null || !before.name().equals(after.name())) {
            changes.put("name", org.egov.calendar.service.audit.CampaignDiff.fromTo(before == null ? null : before.name(), after.name()));
        }
        if (before == null || !new java.util.HashSet<>(before.aliases()).equals(new java.util.HashSet<>(after.aliases()))) {
            changes.put("aliases", org.egov.calendar.service.audit.CampaignDiff.fromTo(
                    before == null ? null : before.aliases(), after.aliases()));
        }
        if (before == null || !java.util.Objects.equals(before.disease(), after.disease())) {
            changes.put("disease", org.egov.calendar.service.audit.CampaignDiff.fromTo(before == null ? null : before.disease(),
                    after.disease()));
        }
        if (!changes.isEmpty()) {
            auditLog.record(org.egov.calendar.service.audit.AuditLog.CAMPAIGN_TYPE, k,
                    before == null ? org.egov.calendar.service.audit.AuditLog.ADDED : org.egov.calendar.service.audit.AuditLog.UPDATED,
                    changes, org.egov.calendar.service.audit.Actor.admin(null), null, null);
        }
        return after;
    }
}
