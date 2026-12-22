package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.Map;

/**
 * A warning as a code plus values, for translated screens. Codes: NO_BOUNDARY_AT_CHECK_LEVEL,
 * TOO_MANY_CAMPAIGNS_COMPARED, DRAFT_PREVIEW_ONLY, CAMPAIGN_NOT_CHECKED.
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class WarningDetail {
    private String code;
    private Map<String, Object> params;
    /** The same warning in English. */
    private String message;
}
