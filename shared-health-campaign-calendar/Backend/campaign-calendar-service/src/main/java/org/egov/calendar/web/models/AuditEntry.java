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

/** One change to a calendar record. Holds no personal data (no email, no person's name, no token). */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class AuditEntry {
    private Long id;
    /** CAMPAIGN, SETTING, COMBINABLE_PAIR, AREA_LIST, SUBSCRIPTION or PARTNER_USER. */
    private String entityType;
    /** The campaign's id in this service, the country key, the pair key, the hierarchy type, ... */
    private String entityId;
    /** CREATED, UPDATED, STATUS_CHANGED, OWNER_EMAILS_STOPPED, ADDED, REMOVED, UPLOADED, CONFIRMED, ... */
    private String action;
    /** Only what changed: {"field": {"from": old, "to": new}}; codes and areas as {"added": [], "removed": []}. */
    private Map<String, Object> changes;
    /** HCM, PARTNER, ADMIN, SYSTEM or EMAIL_LINK. */
    private String actorKind;
    /** The signed-in partner's id in this service, when there was one (never their email or name). */
    private String actorUserId;
    private String sourceSystem;
    /** RequestInfo.msgId of the request that made the change, when it had one. */
    private String requestMsgId;
    /** The country key, or "default". */
    private String country;
    private Long time;
}
