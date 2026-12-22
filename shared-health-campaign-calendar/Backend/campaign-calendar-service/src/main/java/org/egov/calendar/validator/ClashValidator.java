package org.egov.calendar.validator;

import org.egov.calendar.exception.CustomException;
import org.egov.calendar.web.models.ClashDecisionInput;
import org.egov.calendar.web.models.ClashSearchCriteria;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import static org.egov.calendar.exception.ErrorCodes.*;

/** Checks the clash list and decision requests, reporting every problem at once. */
@Component
public class ClashValidator {

    public static final int MAX_LIMIT = 200;
    private static final int MAX_LIST_SIZE = 1000;

    public void validateDecision(ClashDecisionInput d) {
        if (d == null) {
            throw new CustomException(MISSING_CLASH_DECISION, "Decision is required");
        }
        Map<String, String> errors = new LinkedHashMap<>();
        if (!StringUtils.hasText(d.getClashId())) {
            errors.put(INVALID_CLASH_ID, "Decision.clashId is required");
        } else if (!isUuid(d.getClashId().trim())) {
            errors.put(INVALID_CLASH_ID, "Decision.clashId is not a valid id");
        }
        if (d.getDecision() == null) {
            errors.put(INVALID_DECISION,
                    "Decision.decision is required: MARK_CLASH, PROPOSE_COMBINE, ACCEPT_COMBINE or DECLINE_COMBINE");
        }
        if (!StringUtils.hasText(d.getActingCampaignId())) {
            errors.put(INVALID_ACTING_CAMPAIGN,
                    "Decision.actingCampaignId is required: the campaign (of the two) you speak for");
        } else if (d.getActingCampaignId().length() > 128) {
            errors.put(INVALID_ACTING_CAMPAIGN, "Decision.actingCampaignId is longer than 128 characters");
        }
        if (d.getActedBy() != null && d.getActedBy().length() > 256) {
            errors.put(INVALID_FIELD_LENGTH, "Decision.actedBy is longer than 256 characters");
        }
        if (d.getNote() != null && d.getNote().length() > 1000) {
            errors.put(INVALID_FIELD_LENGTH, "Decision.note is longer than 1000 characters");
        }
        if (!errors.isEmpty()) {
            throw new CustomException(errors);
        }
    }

    public void validateSearch(ClashSearchCriteria s) {
        if (s == null) {
            throw new CustomException(MISSING_SEARCH_CRITERIA, "SearchCriteria is required");
        }
        Map<String, String> errors = new LinkedHashMap<>();
        if ((s.getTenantId() != null && s.getTenantId().length() > 64)
                || (s.getCountry() != null && s.getCountry().length() > 64)) {
            errors.put(INVALID_FIELD_LENGTH, "SearchCriteria.tenantId and country are at most 64 characters");
        }
        if (s.getLimit() != null && (s.getLimit() < 1 || s.getLimit() > MAX_LIMIT)) {
            errors.put(INVALID_PAGINATION, "SearchCriteria.limit must be between 1 and " + MAX_LIMIT);
        }
        if (s.getOffset() != null && s.getOffset() < 0) {
            errors.put(INVALID_PAGINATION, "SearchCriteria.offset must not be negative");
        }
        if (tooLong(s.getClashIds()) || tooLong(s.getCampaignIds()) || tooLong(s.getBoundaryCodes())) {
            errors.put(INVALID_FILTER, "A SearchCriteria list has more than " + MAX_LIST_SIZE + " entries");
        }
        if (!errors.isEmpty()) {
            throw new CustomException(errors);
        }
    }

    private static boolean tooLong(java.util.List<?> list) {
        return list != null && list.size() > MAX_LIST_SIZE;
    }

    private static boolean isUuid(String s) {
        try {
            UUID.fromString(s);
            return s.length() == 36;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }
}
