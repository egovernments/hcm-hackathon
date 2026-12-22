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
public class ClashCheckResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    /** Boundary type compared (for example District). */
    private String checkBoundaryType;
    private Integer windowDays;
    /** A flag is raised from this match score. */
    private Integer flagFromPct;
    /** From this score a flag reads Strong match. */
    private Integer strongFromPct;
    private ClashSummary summary;
    private List<ClashResult> results;
    /** Non-fatal notes in English, for example when nothing could be compared. */
    private List<String> warnings;
    /** The same notes as codes plus values, for translated screens. */
    private List<WarningDetail> warningDetails;
    /** Busy areas this campaign runs in: N or more campaigns in one area in one month (overlap rules, step 12). */
    private List<BusyAreaNotice> busyAreaNotices;
}
