package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.Map;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.models.AuditDetails;
import org.egov.fieldwatch.checks.AreaLimit;
import org.egov.fieldwatch.checks.Condition;
import org.egov.fieldwatch.checks.RuleVersion;

/**
 * One version of a rule. The engine sets version, status, proposedBy, decisionComments and auditDetails; what a request says there is ignored.
 * Its content is never changed: a change is a new version.
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
@JsonInclude(JsonInclude.Include.NON_NULL)
@Schema(name = "DigitRule")
public class Rule {
    private String id;
    private Integer version;
    private String tenantId;
    private RuleVersion.Status status;
    @Schema(description = "What is measured. A code from /fieldwatch/signal/v1/_search")
    private String signal;
    @Schema(type = "object", description = "Settings of the measurement. A missing one gets the signal's default")
    private Map<String, Object> params;
    @Schema(description = "All of these must hold. The first one gives the flag its measured value and its limit")
    @Size(max = 10)
    private List<Condition> when;
    @Schema(description = "No flag when all conditions of any of these groups hold")
    @Size(max = 10)
    private List<List<Condition>> skipWhen;
    @Schema(description = "Other limits for some areas. condition counts the conditions of when from 0. The rest of the state keeps the rule's own limit")
    @Size(max = 500)
    private List<AreaLimit> areaLimits;
    private String severity;
    private String title;
    @Schema(description = "Can use {measured}, {threshold}, a parameter or a metric of when")
    private String explanation;
    private String innocentReason;
    private RuleVersion.ProposedBy proposedBy;
    @Schema(description = "Why the rule should change")
    @Size(max = 500)
    private String reason;
    @Schema(description = "The version this change started from. Refused when a newer one is in use")
    private Integer basedOnVersion;
    @Schema(description = "Why it was approved, paused or rejected")
    private String decisionComments;
    private AuditDetails auditDetails;
}
