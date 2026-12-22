package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.calendar.domain.ClashDecision;
import org.egov.calendar.domain.ClashStatus;

import java.util.List;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class ClashSearchCriteria {
    /** Country name or key. Optional: the calendar is shared. */
    private String country;
    /** Optional: flags where either campaign came from this tenant. */
    private String tenantId;
    private List<String> clashIds;
    /** This service's campaign id or the HCM (source) id; matches either side of a clash. */
    private List<String> campaignIds;
    private List<ClashStatus> statuses;
    private List<ClashType> types;
    /** Clashes that share at least one of these areas. */
    private List<String> boundaryCodes;
    private Boolean includeHistory;
    private Integer limit;
    private Integer offset;
}
