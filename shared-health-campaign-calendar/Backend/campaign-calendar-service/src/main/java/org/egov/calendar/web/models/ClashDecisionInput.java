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

/** An owner's decision on a saved clash. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class ClashDecisionInput {
    private String clashId;
    private ClashDecision decision;
    /** Which of the two campaigns the person speaks for: this service's id or the HCM id. */
    private String actingCampaignId;
    /** Who decided (name or email). Not checked until login exists. */
    private String actedBy;
    private String note;
}
