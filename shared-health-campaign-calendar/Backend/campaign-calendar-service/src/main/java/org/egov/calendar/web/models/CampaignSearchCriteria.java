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

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class CampaignSearchCriteria {
    /** Optional: only campaigns from this tenant. The calendar is shared, so usually left out. */
    private String tenantId;
    /** Country name, e.g. Nigeria. */
    private String country;
    /** A place by name path (Nigeria/Plateau) or HCM code: campaigns in it or anywhere under it, never above. */
    private String area;
    /** true: only campaigns the signed-in partner added ("my campaigns"). Needs sign-in. */
    private Boolean mine;
    /** Set by the service from the sign-in, never from the request. */
    @com.fasterxml.jackson.annotation.JsonIgnore
    private java.util.UUID addedBy;
    private List<String> ids;
    private List<String> externalIds;
    private List<String> boundaryCodes;
    private String sourceSystem;
    /** Campaign types (projectType), any of them; case does not matter. */
    private List<String> projectTypes;
    /** Tags, any of them; case does not matter. */
    private List<String> tags;
    private String status;
    /** Campaigns running on or after this date (epoch ms). */
    private Long fromDate;
    /** Campaigns running on or before this date (epoch ms). */
    private Long toDate;
    private Integer limit;
    private Integer offset;
}
