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
public class ClashResult {
    private ClashType type;
    /** Match score 0-100 ("Flagged_overlap_cases"); a flag is raised from the country's cut-off (60 by default). */
    private Integer matchScore;
    /** STRONG (from 80 by default) or GOOD. */
    private String strength;
    /** How the score was worked out, the suggestion and each owner's message. */
    private MatchDetail match;
    /** Saved clash id and where it stands, when this pair is already saved. */
    private String clashId;
    private org.egov.calendar.domain.ClashStatus status;
    private OtherCampaign otherCampaign;
    /** Shared boundary codes at the check level, capped; see sharedBoundaryCount. */
    private List<String> sharedBoundaries;
    private Integer sharedBoundaryCount;
    /** Present for CLASH and COMBINE. */
    private List<OverlapWindow> overlaps;
    /** Present for COMBINE_WITHIN_WINDOW: full days between the two delivery windows. */
    private Integer gapDays;
    /** Plain-language reason from the rules, in English. */
    private String reason;
    /** The same reason as a code plus values, for translated screens: CLASH_OVERLAP, COMBINE_OVERLAP, COMBINE_WITHIN_WINDOW. */
    private String reasonCode;
    private java.util.Map<String, Object> reasonParams;
    /** Present only when explain=true. */
    private String aiSuggestion;
    private AiStatus aiStatus;
}
