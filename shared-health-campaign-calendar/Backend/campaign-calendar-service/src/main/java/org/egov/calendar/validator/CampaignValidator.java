package org.egov.calendar.validator;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.web.models.BoundaryRef;
import org.egov.calendar.web.models.CampaignDetails;
import org.egov.calendar.web.models.CampaignSearchCriteria;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.egov.calendar.exception.ErrorCodes.*;

/** Checks requests and reports every problem at once. */
@Component
@RequiredArgsConstructor
public class CampaignValidator {

    /**
     * Campaign dates must be before 1 January 2101 (UTC): later ones are typing mistakes, and calendar files cannot
     * show a year after 9999.
     */
    static final long LATEST_DATE = 4133980800000L;

    public static final int MAX_SEARCH_LIMIT = 200;
    public static final int MAX_SEARCH_TEXT = 200;
    /** Most values one multi-value search filter (countries, sourceSystems, organisations) takes. */
    public static final int MAX_FILTER_VALUES = 50;

    private final CalendarProperties properties;

    /** For a clash check: no id or name is needed. */
    public void validateForCheck(CampaignDetails details) {
        Map<String, String> errors = new LinkedHashMap<>();
        validateCommon(details, errors);
        throwIfAny(errors);
    }

    /** For saving: the id (in the system it came from) and the name are required as well. */
    public void validateForUpsert(CampaignDetails details) {
        validateForUpsert(details, false);
    }

    /**
     * @param idOptional true when a partner adds a campaign by hand: an id is made for it when none is given
     */
    public void validateForUpsert(CampaignDetails details, boolean idOptional) {
        Map<String, String> errors = new LinkedHashMap<>();
        validateCommon(details, errors);
        if (details != null) {
            if (!idOptional && !StringUtils.hasText(details.getId())) {
                errors.put(INVALID_CAMPAIGN_ID, "CampaignDetails.id (the campaign's id in HCM or the system it comes from) "
                        + "is required to save a campaign");
            }
            if (!StringUtils.hasText(details.getCampaignName())) {
                errors.put(INVALID_CAMPAIGN_NAME, "CampaignDetails.campaignName is required to save a campaign");
            }
        }
        throwIfAny(errors);
    }

    public void validateSearch(CampaignSearchCriteria criteria) {
        Map<String, String> errors = new LinkedHashMap<>();
        if (criteria == null) {
            throw new CustomException(MISSING_SEARCH_CRITERIA, "SearchCriteria is required");
        }
        if ((criteria.getArea() != null && criteria.getArea().length() > 1000)
                || (criteria.getCountry() != null && criteria.getCountry().length() > 64)) {
            errors.put(INVALID_FIELD_LENGTH, "SearchCriteria.area (at most 1000 characters) or country (at most 64) is too long");
        }
        if (criteria.getText() != null && criteria.getText().length() > MAX_SEARCH_TEXT) {
            errors.put(INVALID_FIELD_LENGTH, "SearchCriteria.text must be at most " + MAX_SEARCH_TEXT + " characters");
        }
        checkList(errors, "countries", criteria.getCountries(), 64);
        checkList(errors, "sourceSystems", criteria.getSourceSystems(), 32);
        checkList(errors, "organisations", criteria.getOrganisations(), 256);
        if (criteria.getLimit() != null && (criteria.getLimit() < 1 || criteria.getLimit() > MAX_SEARCH_LIMIT)) {
            errors.put(INVALID_PAGINATION, "SearchCriteria.limit must be between 1 and " + MAX_SEARCH_LIMIT);
        }
        if (criteria.getOffset() != null && criteria.getOffset() < 0) {
            errors.put(INVALID_PAGINATION, "SearchCriteria.offset must not be negative");
        }
        if (criteria.getFromDate() != null && criteria.getToDate() != null
                && criteria.getToDate() < criteria.getFromDate()) {
            errors.put(INVALID_DATES, "SearchCriteria.toDate must not be before fromDate");
        }
        throwIfAny(errors);
    }

    private void validateCommon(CampaignDetails d, Map<String, String> errors) {
        if (d == null) {
            throw new CustomException(MISSING_CAMPAIGN_DETAILS, "CampaignDetails is required");
        }
        if (!StringUtils.hasText(d.getProjectType())) {
            errors.put(INVALID_PROJECT_TYPE, "CampaignDetails.projectType is required");
        }
        checkLength(errors, "tenantId", d.getTenantId(), 64);
        checkLength(errors, "id", d.getId(), 128);
        checkLength(errors, "campaignNumber", d.getCampaignNumber(), 128);
        checkLength(errors, "campaignName", d.getCampaignName(), 512);
        checkLength(errors, "projectType", d.getProjectType(), 128);
        checkLength(errors, "hierarchyType", d.getHierarchyType(), 128);
        checkLength(errors, "sourceSystem", d.getSourceSystem(), 32);
        checkLength(errors, "organisationName", d.getOrganisationName(), 256);
        checkLength(errors, "seriesId", d.getSeriesId(), 128);
        if (d.getOwnerEmail() != null && !d.getOwnerEmail().isBlank()
                && !org.egov.calendar.service.notify.EmailTokens.looksLikeEmail(d.getOwnerEmail())) {
            errors.put(INVALID_EMAIL, "CampaignDetails.ownerEmail must be an email address (at most 320 characters), "
                    + "or \"\" to remove it");
        }
        if (d.getStage() != null && !d.getStage().isBlank()
                && !List.of("PLANNED", "CONFIRMED").contains(d.getStage().trim().toUpperCase(java.util.Locale.ROOT))) {
            errors.put(INVALID_STAGE, "CampaignDetails.stage must be PLANNED (dates may still change) or CONFIRMED "
                    + "(dates settled). Ongoing and completed are worked out from the dates.");
        }
        validateTagsAndLink(d, errors);

        if (d.getStartDate() == null || d.getEndDate() == null) {
            errors.put(INVALID_DATES, "CampaignDetails.startDate and endDate (epoch milliseconds) are required");
        } else if (d.getStartDate() <= 0 || d.getEndDate() <= 0) {
            errors.put(INVALID_DATES, "CampaignDetails.startDate and endDate must be positive epoch milliseconds");
        } else if (d.getStartDate() >= LATEST_DATE || d.getEndDate() >= LATEST_DATE) {
            errors.put(INVALID_DATES, "CampaignDetails.startDate and endDate must be before the year 2101");
        } else if (d.getEndDate() < d.getStartDate()) {
            errors.put(INVALID_DATES, "CampaignDetails.endDate must not be before startDate");
        }
        validateActivities(d, errors);

        if (d.getAreas() != null && !d.getAreas().isEmpty()) {
            // places by name (partners, or HCM when it sends names): checked against the area list when saved
            if (d.getAreas().size() > properties.getClash().getMaxBoundaries()) {
                errors.put(INVALID_BOUNDARIES, "CampaignDetails.areas has " + d.getAreas().size()
                        + " entries; the limit is " + properties.getClash().getMaxBoundaries());
            }
            if (d.getBoundaries() != null && !d.getBoundaries().isEmpty()) {
                validateBoundaries(d.getBoundaries(), errors);
            }
        } else {
            validateBoundaries(d.getBoundaries(), errors);
        }
        // deliveryRules and their cycles are accepted as HCM sends them and ignored: only the campaign dates count
    }

    private void validateBoundaries(List<BoundaryRef> boundaries, Map<String, String> errors) {
        if (boundaries == null || boundaries.isEmpty()) {
            errors.put(INVALID_BOUNDARIES, "Give the campaign's places: CampaignDetails.areas (name paths such as "
                    + "[\"Nigeria\", \"Plateau\", \"Jos North\"]) or CampaignDetails.boundaries (HCM codes)");
            return;
        }
        int max = properties.getClash().getMaxBoundaries();
        if (boundaries.size() > max) {
            errors.put(INVALID_BOUNDARIES, "CampaignDetails.boundaries has " + boundaries.size()
                    + " entries; the limit is " + max);
            return;
        }
        for (int i = 0; i < boundaries.size(); i++) {
            BoundaryRef b = boundaries.get(i);
            if (b == null || !StringUtils.hasText(b.getCode()) || !StringUtils.hasText(b.getType())) {
                errors.put(INVALID_BOUNDARIES, "CampaignDetails.boundaries[" + i + "] needs a code and a type");
                return;
            }
            if (b.getCode().length() > 256 || b.getType().length() > 128) {
                errors.put(INVALID_BOUNDARIES, "CampaignDetails.boundaries[" + i + "] code or type is too long");
                return;
            }
        }
    }

    public static final int MAX_ACTIVITIES = 20;
    public static final int MAX_ACTIVITY_TEXT = 200;

    /**
     * Each activity needs its first and last day and a few words; its days must lie within the campaign's days
     * (compared as whole days in the calendar's zone, so the time of day does not matter).
     */
    private void validateActivities(CampaignDetails d, Map<String, String> errors) {
        List<org.egov.calendar.web.models.CampaignActivity> activities = d.getActivities();
        if (activities == null || activities.isEmpty()) {
            return;
        }
        if (activities.size() > MAX_ACTIVITIES) {
            errors.put(INVALID_ACTIVITIES, "CampaignDetails.activities has " + activities.size() + " entries; the limit is "
                    + MAX_ACTIVITIES);
            return;
        }
        java.time.ZoneId zone = java.time.ZoneId.of(properties.getTimezone());
        boolean campaignDatesOk = d.getStartDate() != null && d.getEndDate() != null && d.getStartDate() > 0
                && d.getEndDate() >= d.getStartDate() && d.getEndDate() < LATEST_DATE;
        for (int i = 0; i < activities.size(); i++) {
            org.egov.calendar.web.models.CampaignActivity a = activities.get(i);
            String at = "CampaignDetails.activities[" + i + "]";
            if (a == null || a.getStartDate() == null || a.getEndDate() == null
                    || a.getStartDate() <= 0 || a.getEndDate() <= 0) {
                errors.put(INVALID_ACTIVITIES, at + " needs startDate and endDate (epoch milliseconds)");
                return;
            }
            if (a.getEndDate() < a.getStartDate()) {
                errors.put(INVALID_ACTIVITIES, at + ".endDate must not be before its startDate");
                return;
            }
            if (!StringUtils.hasText(a.getWhat()) || a.getWhat().trim().length() > MAX_ACTIVITY_TEXT) {
                errors.put(INVALID_ACTIVITIES, at + ".what is required: what happens, in at most " + MAX_ACTIVITY_TEXT
                        + " characters");
                return;
            }
            if (campaignDatesOk && (day(a.getStartDate(), zone).isBefore(day(d.getStartDate(), zone))
                    || day(a.getEndDate(), zone).isAfter(day(d.getEndDate(), zone)))) {
                errors.put(INVALID_ACTIVITIES, at + " must take place within the campaign's dates");
                return;
            }
        }
    }

    private static java.time.LocalDate day(long epochMillis, java.time.ZoneId zone) {
        return java.time.LocalDate.ofInstant(java.time.Instant.ofEpochMilli(epochMillis), zone);
    }

    public static final int MAX_TAGS = 20;
    public static final int MAX_TAG_LENGTH = 50;

    private static void validateTagsAndLink(CampaignDetails d, Map<String, String> errors) {
        if (d.getTags() != null) {
            if (d.getTags().size() > MAX_TAGS) {
                errors.put(INVALID_TAGS, "CampaignDetails.tags has more than " + MAX_TAGS + " entries");
            } else if (d.getTags().stream().anyMatch(t -> t != null && t.trim().length() > MAX_TAG_LENGTH)) {
                errors.put(INVALID_TAGS, "Each tag must be at most " + MAX_TAG_LENGTH + " characters");
            }
        }
        if (StringUtils.hasText(d.getPlanUrl())) {
            String url = d.getPlanUrl().trim();
            if (url.length() > 1000 || !(url.startsWith("https://") || url.startsWith("http://")) || url.contains(" ")) {
                errors.put(INVALID_PLAN_URL, "CampaignDetails.planUrl must be a web link starting with https:// "
                        + "(at most 1000 characters)");
            }
        }
    }

    private static void checkList(Map<String, String> errors, String field, List<String> values, int maxLength) {
        if (values == null) {
            return;
        }
        if (values.size() > MAX_FILTER_VALUES) {
            errors.putIfAbsent(INVALID_FIELD_LENGTH, "SearchCriteria." + field + " has more than " + MAX_FILTER_VALUES
                    + " values");
        } else if (values.stream().anyMatch(v -> v != null && v.length() > maxLength)) {
            errors.putIfAbsent(INVALID_FIELD_LENGTH, "Each value of SearchCriteria." + field + " must be at most "
                    + maxLength + " characters");
        }
    }

    private static void checkLength(Map<String, String> errors, String field, String value, int max) {
        if (value != null && value.length() > max) {
            errors.putIfAbsent(INVALID_FIELD_LENGTH, "CampaignDetails." + field + " is longer than " + max + " characters");
        }
    }

    private static void throwIfAny(Map<String, String> errors) {
        if (!errors.isEmpty()) {
            throw new CustomException(errors);
        }
    }
}
