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
    /**
     * Free text, case does not matter. Every word must be found in the campaign's id, number, name, project type,
     * campaign type (code or name), organisation, source system, country, area names, HCM codes or tags.
     */
    private String text;
    /** Country name, e.g. Nigeria. */
    private String country;
    /** Country names, any of them (together with country). */
    private List<String> countries;
    /** A place by name path (Nigeria/Plateau) or HCM code: campaigns in it or anywhere under it, never above. */
    private String area;
    /** With area, true: also campaigns listed for a whole place above it (a state-wide campaign reaches each of its districts). */
    private Boolean areaAndAbove;
    /** true: only campaigns the signed-in partner added ("my campaigns"). Needs sign-in. */
    private Boolean mine;
    /** Set by the service from the sign-in, never from the request. */
    @com.fasterxml.jackson.annotation.JsonIgnore
    private java.util.UUID addedBy;

    /** Set by the service from calendar.countries, never from the request: only campaigns in these countries. */
    @com.fasterxml.jackson.annotation.JsonIgnore
    private List<String> shownCountries;
    private List<String> ids;
    private List<String> externalIds;
    private List<String> boundaryCodes;
    private String sourceSystem;
    /** Source systems, any of them (together with sourceSystem): HCM, DHIS2, COMMCARE, REVEAL, MANUAL, ... */
    private List<String> sourceSystems;
    /** Organisations (partners) by name, any of them; case and surrounding spaces do not matter. */
    private List<String> organisations;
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
