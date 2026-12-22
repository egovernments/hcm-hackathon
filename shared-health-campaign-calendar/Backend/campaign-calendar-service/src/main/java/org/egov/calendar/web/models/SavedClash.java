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

/** A clash between two saved campaigns, with where it stands. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class SavedClash {
    private String id;
    /** Older name of country. */
    private String tenantId;
    /** The country the flag belongs to (its key), or "default" when only HCM codes are known. */
    private String country;
    private ClashType type;
    private Integer matchScore;
    private String strength;
    private MatchDetail match;
    private ClashStatus status;
    /** The two campaigns, in no particular order. */
    private List<OtherCampaign> campaigns;
    private List<String> sharedBoundaries;
    private Integer sharedBoundaryCount;
    /** For CLASH and COMBINE: first and last overlapping day and the number of overlapping days. */
    private OverlapWindow overlap;
    /** For COMBINE_WITHIN_WINDOW: free days between the two. */
    private Integer gapDays;
    private String reason;
    /** Same as in a check result: a code plus values for translated screens. */
    private String reasonCode;
    private java.util.Map<String, Object> reasonParams;
    /** Set while a combine suggestion is waiting (and kept once combined). */
    private String proposedByCampaignId;
    /** Why the system closed it. */
    private String resolutionNote;
    /** Decisions that can be made now. */
    private List<ClashDecision> allowedDecisions;
    private Long createdTime;
    private Long lastModifiedTime;
    private Long resolvedTime;
    /** Only when includeHistory=true. */
    private List<ClashHistoryEntry> history;
}
