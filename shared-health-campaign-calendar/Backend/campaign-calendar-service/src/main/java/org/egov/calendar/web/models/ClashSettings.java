package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class ClashSettings {
    /** Country name or key (e.g. Nigeria), or "default" for every country without its own values. */
    private String country;
    /** Older name of country; still accepted. */
    private String tenantId;
    /** Boundary type compared, for example District (case does not matter). */
    private String checkBoundaryType;
    /** Days between two combinable campaigns that still count as "can combine" (0 to 365). */
    private Integer windowDays;
    /** A flag is raised from this match score (default 60). */
    private Integer flagFromPct;
    /** From this score the flag reads Strong match (default 80). */
    private Integer strongFromPct;
    /** A busy-area notice shows when this many campaigns run in one area in one month (default 5). */
    private Integer busyAreaCampaigns;
    /** The score's weights: place, dates, campaign type (default 40, 30, 30; they add up to 100). */
    private Integer placeWeight;
    private Integer datesWeight;
    private Integer typeWeight;
    /** Read only. TENANT: the tenant's own values; DEFAULT: the values for all tenants are used. */
    private String appliesFrom;
}
