package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;
import java.util.Map;

/** What to look for in the audit log. Everything is optional. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class AuditSearchCriteria {
    /** CAMPAIGN, SETTING, COMBINABLE_PAIR, AREA_LIST, SUBSCRIPTION or PARTNER_USER. */
    private String entityType;
    /** For CAMPAIGN: this service's id, or the campaign's id in the system it came from (see sourceSystem). */
    private String entityId;
    /** With entityType CAMPAIGN and an id from another system: that system (default HCM). */
    private String sourceSystem;
    /** A country name or key, or "default". */
    private String country;
    private List<String> actions;
    /** Epoch milliseconds, inclusive. */
    private Long fromDate;
    private Long toDate;
    /** 1 to 200, default 50. */
    private Integer limit;
    private Integer offset;
}
