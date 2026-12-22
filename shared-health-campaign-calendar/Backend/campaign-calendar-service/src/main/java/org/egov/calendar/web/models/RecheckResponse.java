package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/** What a re-check of every saved campaign did. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class RecheckResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;
    private int campaignsChecked;
    /** Flags found now (open or kept), counted once per campaign checked, so a pair counts twice. */
    private int flagsFound;
    private int flagsClosed;
    private int campaignsFailed;
    private long tookMs;
}
