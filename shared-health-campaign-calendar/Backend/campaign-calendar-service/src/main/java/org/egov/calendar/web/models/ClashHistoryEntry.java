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

/** One thing that happened to a saved clash. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class ClashHistoryEntry {
    /** FOUND, REOPENED, TYPE_CHANGED, AUTO_RESOLVED, or an owner's decision. */
    private String action;
    private String actingCampaignId;
    private String actedBy;
    private String note;
    private ClashStatus fromStatus;
    private ClashStatus toStatus;
    private Long time;
}
