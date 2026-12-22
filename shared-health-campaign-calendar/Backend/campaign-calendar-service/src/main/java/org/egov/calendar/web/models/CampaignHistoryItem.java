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

/**
 * One step in a campaign's history: a change to the campaign itself (kind CAMPAIGN, from the audit log) or a step
 * in one of its saved flags (kind FLAG: found, reopened, closed, an owner's decision, ...).
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class CampaignHistoryItem {
    /** CAMPAIGN or FLAG. */
    private String kind;
    private Long time;
    private String action;
    /** CAMPAIGN: only what changed, as in the audit log. */
    private Map<String, Object> changes;
    /** CAMPAIGN: HCM, PARTNER, ADMIN, SYSTEM or EMAIL_LINK. FLAG: SYSTEM for automatic steps. */
    private String actorKind;
    private String actorUserId;
    private String sourceSystem;
    private String requestMsgId;
    /** FLAG: the saved flag, the other campaign in it and the flag's kind. */
    private String clashId;
    private String otherCampaignId;
    private ClashType clashType;
    /** FLAG: which of the two campaigns an owner spoke for (who it was is never shown). */
    private String actingCampaignId;
    private org.egov.calendar.domain.ClashStatus fromStatus;
    private org.egov.calendar.domain.ClashStatus toStatus;
    private String note;
}
